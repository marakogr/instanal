use std::{
    collections::BTreeMap,
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use fastembed::{
    InitOptionsUserDefined, Pooling, QuantizationMode, TextEmbedding, TokenizerFiles,
    UserDefinedEmbeddingModel,
};
use serde::{Deserialize, Serialize};

/// Model identifier stored next to every vector. Change it when the model or
/// document format changes so a fresh index is built without mixing spaces.
pub const EMBED_MODEL_ID: &str = "multilingual-e5-small-int8-v1";
pub const EMBED_DIM: usize = 384;

const MODEL_DIR: &str = "embed-model";
const INDEX_STATE_FILE: &str = "embed-index-state.json";
const ASSET_BASE_URL: &str = "https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/";

#[derive(Default, Serialize, Deserialize)]
struct IndexStateFile {
    #[serde(default)]
    chats: BTreeMap<String, ChatIndexState>,
}

#[derive(Serialize, Deserialize)]
struct ChatIndexState {
    model: String,
    total: usize,
    indexed_at_ms: i64,
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0)
}

fn read_index_state(data_dir: &Path) -> IndexStateFile {
    fs::read(data_dir.join(INDEX_STATE_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// Whether the index was explicitly built for this conversation. Shared
/// vectors for the same Reel code may already exist from another chat, but a
/// new chat still gets its own explicit build state.
pub fn chat_index_built(data_dir: &Path, conversation_id: &str, model: &str) -> bool {
    read_index_state(data_dir)
        .chats
        .get(conversation_id)
        .is_some_and(|state| state.model == model)
}

pub fn mark_chat_indexed(
    data_dir: &Path,
    conversation_id: &str,
    model: &str,
    total: usize,
) -> Result<(), String> {
    let mut state = read_index_state(data_dir);
    state.chats.insert(
        conversation_id.to_owned(),
        ChatIndexState {
            model: model.to_owned(),
            total,
            indexed_at_ms: now_ms(),
        },
    );
    let payload =
        serde_json::to_vec_pretty(&state).map_err(|_| "embed_index_state_failed".to_owned())?;
    let path = data_dir.join(INDEX_STATE_FILE);
    let temporary = data_dir.join(format!("{INDEX_STATE_FILE}.tmp"));
    fs::write(&temporary, payload).map_err(|_| "embed_index_state_failed".to_owned())?;
    if path.exists() {
        let _ = fs::remove_file(&path);
    }
    fs::rename(&temporary, &path).map_err(|_| "embed_index_state_failed".to_owned())
}

struct Asset {
    local_name: &'static str,
    remote_path: &'static str,
    min_bytes: u64,
    expected_bytes: u64,
}

const ASSETS: &[Asset] = &[
    Asset {
        local_name: "model.onnx",
        remote_path: "onnx/model_quantized.onnx",
        min_bytes: 110_000_000,
        expected_bytes: 118_308_185,
    },
    Asset {
        local_name: "tokenizer.json",
        remote_path: "tokenizer.json",
        min_bytes: 15_000_000,
        expected_bytes: 17_082_730,
    },
    Asset {
        local_name: "config.json",
        remote_path: "config.json",
        min_bytes: 100,
        expected_bytes: 658,
    },
    Asset {
        local_name: "special_tokens_map.json",
        remote_path: "special_tokens_map.json",
        min_bytes: 50,
        expected_bytes: 167,
    },
    Asset {
        local_name: "tokenizer_config.json",
        remote_path: "tokenizer_config.json",
        min_bytes: 100,
        expected_bytes: 443,
    },
];

#[derive(Clone, Debug, Serialize)]
pub struct EmbedDownloadProgress {
    pub received: u64,
    pub total: u64,
}

fn model_dir(data_dir: &Path) -> PathBuf {
    data_dir.join(MODEL_DIR)
}

fn asset_path(data_dir: &Path, asset: &Asset) -> PathBuf {
    model_dir(data_dir).join(asset.local_name)
}

fn asset_ready(path: &Path, asset: &Asset) -> bool {
    fs::metadata(path)
        .map(|metadata| metadata.is_file() && metadata.len() >= asset.min_bytes)
        .unwrap_or(false)
}

pub fn model_present(data_dir: &Path) -> bool {
    ASSETS
        .iter()
        .all(|asset| asset_ready(&asset_path(data_dir, asset), asset))
}

fn expected_total_bytes() -> u64 {
    ASSETS.iter().map(|asset| asset.expected_bytes).sum()
}

/// Downloads the bundled-free int8 embedding model into the app data folder.
/// Network access is explicit: only called from the user's download button.
pub fn download_model(
    data_dir: &Path,
    mut on_progress: impl FnMut(EmbedDownloadProgress),
) -> Result<(), String> {
    let dir = model_dir(data_dir);
    fs::create_dir_all(&dir).map_err(|_| "embed_model_save_failed".to_owned())?;
    let client = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(30 * 60))
        .user_agent("Instanal desktop")
        .build()
        .map_err(|_| "embed_model_download_failed".to_owned())?;
    let total = expected_total_bytes();
    let mut received_total = 0u64;
    on_progress(EmbedDownloadProgress { received: 0, total });
    for asset in ASSETS {
        let destination = asset_path(data_dir, asset);
        if asset_ready(&destination, asset) {
            received_total = (received_total + asset.expected_bytes).min(total);
            on_progress(EmbedDownloadProgress {
                received: received_total,
                total,
            });
            continue;
        }
        let part = dir.join(format!("{}.part", asset.local_name));
        let _ = fs::remove_file(&part);
        let url = format!("{ASSET_BASE_URL}{}", asset.remote_path);
        let mut file = File::create(&part).map_err(|_| "embed_model_save_failed".to_owned())?;
        let mut response = client
            .get(&url)
            .send()
            .map_err(|_| "embed_model_download_failed".to_owned())?;
        if !response.status().is_success() {
            let _ = fs::remove_file(&part);
            return Err("embed_model_download_failed".to_owned());
        }
        let mut buffer = [0u8; 64 * 1024];
        let mut file_received = 0u64;
        loop {
            let read = response
                .read(&mut buffer)
                .map_err(|_| "embed_model_download_failed".to_owned())?;
            if read == 0 {
                break;
            }
            if file.write_all(&buffer[..read]).is_err() {
                let _ = fs::remove_file(&part);
                return Err("embed_model_save_failed".to_owned());
            }
            file_received += read as u64;
            received_total = (received_total + read as u64).min(total);
            on_progress(EmbedDownloadProgress {
                received: received_total,
                total,
            });
        }
        if file.flush().is_err() {
            let _ = fs::remove_file(&part);
            return Err("embed_model_save_failed".to_owned());
        }
        drop(file);
        if file_received < asset.min_bytes {
            let _ = fs::remove_file(&part);
            return Err("embed_model_download_failed".to_owned());
        }
        if destination.exists() {
            let _ = fs::remove_file(&destination);
        }
        fs::rename(&part, &destination).map_err(|_| "embed_model_save_failed".to_owned())?;
    }
    if !model_present(data_dir) {
        return Err("embed_model_download_failed".to_owned());
    }
    Ok(())
}

pub struct Embedder {
    model: TextEmbedding,
}

impl Embedder {
    pub fn load(data_dir: &Path) -> Result<Self, String> {
        if !model_present(data_dir) {
            return Err("embed_model_missing".to_owned());
        }
        let read = |name: &str| -> Result<Vec<u8>, String> {
            fs::read(model_dir(data_dir).join(name))
                .map_err(|_| "embed_model_load_failed".to_owned())
        };
        let tokenizer_files = TokenizerFiles {
            tokenizer_file: read("tokenizer.json")?,
            config_file: read("config.json")?,
            special_tokens_map_file: read("special_tokens_map.json")?,
            tokenizer_config_file: read("tokenizer_config.json")?,
        };
        let onnx_file = read("model.onnx")?;
        let user_model = UserDefinedEmbeddingModel::new(onnx_file, tokenizer_files)
            .with_pooling(Pooling::Mean)
            .with_quantization(QuantizationMode::None);
        let model = TextEmbedding::try_new_from_user_defined(
            user_model,
            InitOptionsUserDefined::new().with_max_length(512),
        )
        .map_err(|_| "embed_model_load_failed".to_owned())?;
        Ok(Self { model })
    }

    pub fn embed_passages(&self, texts: &[String]) -> Result<Vec<Vec<f32>>, String> {
        if texts.is_empty() {
            return Ok(Vec::new());
        }
        let prepared: Vec<String> = texts
            .iter()
            .map(|text| format!("passage: {}", truncate_chars(text, 8_000)))
            .collect();
        let embeddings = self
            .model
            .embed(prepared, Some(16))
            .map_err(|_| "embed_inference_failed".to_owned())?;
        let mut result = Vec::with_capacity(embeddings.len());
        for embedding in embeddings {
            if embedding.len() != EMBED_DIM {
                return Err("embed_inference_failed".to_owned());
            }
            result.push(normalize(embedding));
        }
        Ok(result)
    }

    pub fn embed_query(&self, query: &str) -> Result<Vec<f32>, String> {
        let prepared = format!("query: {}", truncate_chars(query.trim(), 2_000));
        let embeddings = self
            .model
            .embed(vec![prepared], Some(1))
            .map_err(|_| "embed_inference_failed".to_owned())?;
        let embedding = embeddings
            .into_iter()
            .next()
            .ok_or_else(|| "embed_inference_failed".to_owned())?;
        if embedding.len() != EMBED_DIM {
            return Err("embed_inference_failed".to_owned());
        }
        Ok(normalize(embedding))
    }
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_owned();
    }
    text.chars().take(max_chars).collect()
}

fn normalize(mut vector: Vec<f32>) -> Vec<f32> {
    let norm = vector.iter().map(|value| value * value).sum::<f32>().sqrt();
    if norm > 0.0 {
        for value in &mut vector {
            *value /= norm;
        }
    }
    vector
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_model_is_reported_without_network() {
        let dir = std::env::temp_dir().join(format!("instanal-embed-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        assert!(!model_present(&dir));
        let error = match Embedder::load(&dir) {
            Ok(_) => panic!("model should not load"),
            Err(error) => error,
        };
        assert_eq!(error, "embed_model_missing");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn normalization_produces_unit_vector() {
        let vector = normalize(vec![3.0, 4.0, 0.0]);
        let norm = vector.iter().map(|value| value * value).sum::<f32>().sqrt();
        assert!((norm - 1.0).abs() < 1e-5);
        assert!((vector[0] - 0.6).abs() < 1e-5);
        assert!((vector[1] - 0.8).abs() < 1e-5);
    }

    #[test]
    fn truncation_is_character_safe() {
        let text = "привет";
        assert_eq!(truncate_chars(text, 3), "при");
    }

    #[test]
    fn index_state_is_tracked_per_conversation_and_model() {
        let dir =
            std::env::temp_dir().join(format!("instanal-embed-state-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        assert!(!chat_index_built(&dir, "chat-a", "model-1"));
        mark_chat_indexed(&dir, "chat-a", "model-1", 3).unwrap();
        assert!(chat_index_built(&dir, "chat-a", "model-1"));
        assert!(!chat_index_built(&dir, "chat-a", "model-2"));
        assert!(!chat_index_built(&dir, "chat-b", "model-1"));
        mark_chat_indexed(&dir, "chat-a", "model-2", 4).unwrap();
        assert!(!chat_index_built(&dir, "chat-a", "model-1"));
        assert!(chat_index_built(&dir, "chat-a", "model-2"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    #[ignore = "downloads the ~129 MB model and runs local ONNX inference"]
    fn downloads_model_and_ranks_related_texts() {
        let data_dir = std::env::var_os("INSTANAL_EMBED_TEST_DIR")
            .map(PathBuf::from)
            .expect("set INSTANAL_EMBED_TEST_DIR to the app data folder");
        fs::create_dir_all(&data_dir).unwrap();
        let mut last_received = 0u64;
        let mut last_total = 0u64;
        download_model(&data_dir, |progress| {
            last_received = progress.received;
            last_total = progress.total;
        })
        .expect("download embedding model");
        assert!(last_total > 0);
        assert_eq!(last_received, last_total);
        assert!(model_present(&data_dir));

        let embedder = Embedder::load(&data_dir).expect("load ONNX model");
        let query = embedder.embed_query("рецепты вкусной еды").unwrap();
        assert_eq!(query.len(), EMBED_DIM);
        let docs = embedder
            .embed_passages(&[
                "Тема: Еда и рецепты. Быстрый ужин из трёх продуктов.".to_owned(),
                "Тема: Автомобили. Обзор нового двигателя и тест-драйв.".to_owned(),
                "Тема: Спорт. Лучшие голы футбольного тура.".to_owned(),
            ])
            .unwrap();
        let scores: Vec<f32> = docs
            .iter()
            .map(|doc| doc.iter().zip(&query).map(|(a, b)| a * b).sum())
            .collect();
        assert!(
            scores[0] > scores[1] && scores[0] > scores[2],
            "unexpected semantic scores: {scores:?}"
        );
        println!("semantic similarity scores: {scores:?}");
    }
}
