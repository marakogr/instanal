//! Export a saved analysis as DOCX or PDF.
//!
//! The source is the stored Markdown-like body. Only headings, lists,
//! paragraphs and simple inline emphasis are interpreted; everything is
//! written as plain text, so provider output is never executed.

use std::{
    fs::File,
    io::Write,
    path::{Path, PathBuf},
};

use genpdf::{
    Document, Element,
    elements::{Break, Paragraph},
    fonts::{FontData, FontFamily},
    style::Style,
};
use instanal_core::store::AnalysisRecord;
use serde::{Deserialize, Serialize};
use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ExportFormat {
    Docx,
    Pdf,
}

impl ExportFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Docx => "docx",
            Self::Pdf => "pdf",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Docx => "Word",
            Self::Pdf => "PDF",
        }
    }
}

pub fn default_name(record: &AnalysisRecord, format: ExportFormat) -> String {
    let kind = if record.kind == "comparison" {
        "comparison"
    } else {
        "chat"
    };
    let mode = if record.mode == "brief" {
        "brief"
    } else {
        "detailed"
    };
    format!(
        "instanal-{kind}-{mode}-{}.{}",
        record.id,
        format.extension()
    )
}

pub fn export(record: &AnalysisRecord, format: ExportFormat, path: &Path) -> Result<(), String> {
    match format {
        ExportFormat::Docx => write_docx(record, path),
        ExportFormat::Pdf => write_pdf(record, path),
    }
}

fn heading(record: &AnalysisRecord) -> &'static str {
    if record.kind == "comparison" {
        "Сравнение чатов"
    } else {
        "Анализ чата"
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum BlockKind {
    Title,
    Heading,
    Paragraph,
    Bullet,
    Quote,
}

struct Block {
    kind: BlockKind,
    text: String,
}

fn inline_text(raw: &str) -> String {
    let mut text = raw.replace("**", "").replace("__", "").replace('`', "");
    // Keep the label of [label](url) and drop the target.
    while let Some(open) = text.find('[') {
        let Some(close) = text[open..].find(']').map(|index| open + index) else {
            break;
        };
        let after = close + 1;
        if text[after..].starts_with('(')
            && let Some(end) = text[after..].find(')').map(|index| after + index)
        {
            let label = text[open + 1..close].to_owned();
            text.replace_range(open..=end, &label);
            continue;
        }
        break;
    }
    text.replace('*', "").trim().to_owned()
}

fn flush_paragraph(lines: &mut Vec<String>, blocks: &mut Vec<Block>) {
    if lines.is_empty() {
        return;
    }
    let text = inline_text(&lines.join(" "));
    if !text.is_empty() {
        blocks.push(Block {
            kind: BlockKind::Paragraph,
            text,
        });
    }
    lines.clear();
}

fn is_ordered_item(line: &str) -> bool {
    let trimmed = line.trim_start();
    trimmed.starts_with(char::is_numeric) && trimmed.contains(". ")
}

fn blocks(record: &AnalysisRecord) -> Vec<Block> {
    let mut result = vec![Block {
        kind: BlockKind::Title,
        text: heading(record).to_owned(),
    }];
    let mut paragraph: Vec<String> = Vec::new();
    for line in record.body.lines() {
        let line = line.trim_end();
        if line.trim().is_empty() {
            flush_paragraph(&mut paragraph, &mut result);
            continue;
        }
        if let Some(text) = line.strip_prefix("### ") {
            flush_paragraph(&mut paragraph, &mut result);
            result.push(Block {
                kind: BlockKind::Heading,
                text: inline_text(text),
            });
            continue;
        }
        if let Some(text) = line.strip_prefix("## ") {
            flush_paragraph(&mut paragraph, &mut result);
            result.push(Block {
                kind: BlockKind::Heading,
                text: inline_text(text),
            });
            continue;
        }
        if let Some(text) = line.strip_prefix("# ") {
            flush_paragraph(&mut paragraph, &mut result);
            result.push(Block {
                kind: BlockKind::Heading,
                text: inline_text(text),
            });
            continue;
        }
        if let Some(text) = line.strip_prefix("> ") {
            flush_paragraph(&mut paragraph, &mut result);
            result.push(Block {
                kind: BlockKind::Quote,
                text: inline_text(text),
            });
            continue;
        }
        if let Some(text) = line.strip_prefix("- ").or_else(|| line.strip_prefix("* ")) {
            flush_paragraph(&mut paragraph, &mut result);
            result.push(Block {
                kind: BlockKind::Bullet,
                text: inline_text(text),
            });
            continue;
        }
        if is_ordered_item(line) {
            flush_paragraph(&mut paragraph, &mut result);
            result.push(Block {
                kind: BlockKind::Bullet,
                text: inline_text(line.trim_start()),
            });
            continue;
        }
        if line.trim().chars().all(|value| value == '-') {
            flush_paragraph(&mut paragraph, &mut result);
            continue;
        }
        paragraph.push(line.trim().to_owned());
    }
    flush_paragraph(&mut paragraph, &mut result);
    result
}

fn xml_escape(raw: &str) -> String {
    raw.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn docx_run(text: &str, size: u32, bold: bool, italic: bool, color: Option<&str>) -> String {
    let bold = if bold { "<w:b/>" } else { "" };
    let italic = if italic { "<w:i/>" } else { "" };
    let color = color
        .map(|value| format!(r#"<w:color w:val="{value}"/>"#))
        .unwrap_or_default();
    format!(
        r#"<w:r><w:rPr>{bold}{italic}<w:sz w:val="{size}"/><w:szCs w:val="{size}"/>{color}</w:rPr><w:t xml:space="preserve">{}</w:t></w:r>"#,
        xml_escape(text)
    )
}

struct ParagraphStyle {
    size: u32,
    bold: bool,
    italic: bool,
    color: Option<&'static str>,
    indent: &'static str,
    before: u32,
}

fn paragraph_style(kind: BlockKind) -> ParagraphStyle {
    match kind {
        BlockKind::Title => ParagraphStyle {
            size: 36,
            bold: true,
            italic: false,
            color: None,
            indent: "",
            before: 0,
        },
        BlockKind::Heading => ParagraphStyle {
            size: 28,
            bold: true,
            italic: false,
            color: None,
            indent: "",
            before: 240,
        },
        BlockKind::Paragraph => ParagraphStyle {
            size: 22,
            bold: false,
            italic: false,
            color: None,
            indent: "",
            before: 100,
        },
        BlockKind::Bullet => ParagraphStyle {
            size: 22,
            bold: false,
            italic: false,
            color: None,
            indent: r#"<w:ind w:left="360" w:hanging="180"/>"#,
            before: 40,
        },
        BlockKind::Quote => ParagraphStyle {
            size: 22,
            bold: false,
            italic: true,
            color: Some("555555"),
            indent: r#"<w:ind w:left="360"/>"#,
            before: 80,
        },
    }
}

fn docx_paragraph(block: &Block) -> String {
    let style = paragraph_style(block.kind);
    let text = if block.kind == BlockKind::Bullet {
        format!("• {}", block.text)
    } else {
        block.text.clone()
    };
    format!(
        r#"<w:p><w:pPr><w:spacing w:before="{}" w:after="120"/>{}</w:pPr>{}</w:p>"#,
        style.before,
        style.indent,
        docx_run(&text, style.size, style.bold, style.italic, style.color)
    )
}

fn document_xml(record: &AnalysisRecord) -> String {
    let body = blocks(record)
        .iter()
        .map(docx_paragraph)
        .collect::<String>();
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>{body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body>
</w:document>"#
    )
}

fn core_xml(record: &AnalysisRecord) -> String {
    format!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>{}</dc:title><dc:creator>Instanal</dc:creator><cp:lastModifiedBy>Instanal</cp:lastModifiedBy>
</cp:coreProperties>"#,
        xml_escape(heading(record))
    )
}

fn write_docx(record: &AnalysisRecord, path: &Path) -> Result<(), String> {
    let file = File::create(path).map_err(|_| "export_write_failed".to_owned())?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let files = [
        (
            "[Content_Types].xml",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>"#
                .to_owned(),
        ),
        (
            "_rels/.rels",
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>"#
                .to_owned(),
        ),
        ("word/document.xml", document_xml(record)),
        ("docProps/core.xml", core_xml(record)),
    ];
    for (name, content) in files {
        zip.start_file(name, options)
            .map_err(|_| "export_write_failed".to_owned())?;
        zip.write_all(content.as_bytes())
            .map_err(|_| "export_write_failed".to_owned())?;
    }
    zip.finish().map_err(|_| "export_write_failed".to_owned())?;
    Ok(())
}

fn font_candidates() -> Vec<(PathBuf, [&'static str; 4])> {
    vec![
        (
            PathBuf::from(r"C:\Windows\Fonts"),
            ["arial.ttf", "arialbd.ttf", "ariali.ttf", "arialbi.ttf"],
        ),
        (
            PathBuf::from(r"C:\Windows\Fonts"),
            [
                "segoeui.ttf",
                "segoeuib.ttf",
                "segoeuii.ttf",
                "segoeuiz.ttf",
            ],
        ),
        (
            PathBuf::from("/usr/share/fonts/truetype/dejavu"),
            [
                "DejaVuSans.ttf",
                "DejaVuSans-Bold.ttf",
                "DejaVuSans-Oblique.ttf",
                "DejaVuSans-BoldOblique.ttf",
            ],
        ),
        (
            PathBuf::from("/usr/share/fonts/truetype/liberation"),
            [
                "LiberationSans-Regular.ttf",
                "LiberationSans-Bold.ttf",
                "LiberationSans-Italic.ttf",
                "LiberationSans-BoldItalic.ttf",
            ],
        ),
        (
            PathBuf::from("/System/Library/Fonts/Supplemental"),
            [
                "Arial.ttf",
                "Arial Bold.ttf",
                "Arial Italic.ttf",
                "Arial Bold Italic.ttf",
            ],
        ),
    ]
}

fn font_family() -> Result<FontFamily<FontData>, String> {
    for (directory, files) in font_candidates() {
        if !directory.join(files[0]).is_file() {
            continue;
        }
        let load = |name: &str| FontData::load(directory.join(name), None);
        let Ok(regular) = load(files[0]) else {
            continue;
        };
        let bold = load(files[1]).unwrap_or_else(|_| regular.clone());
        let italic = load(files[2]).unwrap_or_else(|_| regular.clone());
        let bold_italic = load(files[3]).unwrap_or_else(|_| bold.clone());
        return Ok(FontFamily {
            regular,
            bold,
            italic,
            bold_italic,
        });
    }
    Err("export_font_unavailable".to_owned())
}

fn write_pdf(record: &AnalysisRecord, path: &Path) -> Result<(), String> {
    let family = font_family()?;
    let mut document = Document::new(family);
    document.set_title(heading(record));
    document.set_font_size(11);
    document.set_line_spacing(1.15);
    let mut decorator = genpdf::SimplePageDecorator::new();
    decorator.set_margins(18);
    document.set_page_decorator(decorator);

    for block in blocks(record) {
        let style = match block.kind {
            BlockKind::Title => Style::new().bold().with_font_size(18),
            BlockKind::Heading => Style::new().bold().with_font_size(14),
            BlockKind::Paragraph => Style::new().with_font_size(11),
            BlockKind::Bullet => Style::new().with_font_size(11),
            BlockKind::Quote => Style::new().italic().with_font_size(11),
        };
        let text = if block.kind == BlockKind::Bullet {
            format!("• {}", block.text)
        } else {
            block.text
        };
        document.push(Paragraph::new(text).styled(style));
        if block.kind != BlockKind::Title {
            document.push(Break::new(0.35));
        }
    }
    document
        .render_to_file(path)
        .map_err(|_| "export_write_failed".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(body: &str) -> AnalysisRecord {
        AnalysisRecord {
            id: 7,
            kind: "conversation".into(),
            conversation_id: Some("chat".into()),
            targets: vec!["chat".into()],
            mode: "detailed".into(),
            period: r#""all""#.into(),
            timezone: "Europe/Moscow".into(),
            granularity: r#""month""#.into(),
            provider: "deep_seek".into(),
            model: "deepseek-chat".into(),
            body: body.into(),
            created_at: 1_700_000_000_000,
        }
    }

    #[test]
    fn markdown_blocks_are_parsed_without_control_markup() {
        let parsed = blocks(&record(
            "## Главное\n\n**Жирный** текст и [ссылка](https://example.com).\n\n- один\n- два\n\n1. три",
        ));
        assert_eq!(parsed[0].kind, BlockKind::Title);
        assert_eq!(parsed[1].kind, BlockKind::Heading);
        assert!(
            parsed
                .iter()
                .filter(|block| block.kind == BlockKind::Bullet)
                .count()
                == 3
        );
        assert!(
            parsed
                .iter()
                .any(|block| block.text.contains("Жирный текст и ссылка."))
        );
        assert!(!parsed.iter().any(|block| block.text.contains("http")));
    }

    #[test]
    fn export_names_include_kind_mode_and_extension() {
        let item = record("ok");
        assert_eq!(
            default_name(&item, ExportFormat::Docx),
            "instanal-chat-detailed-7.docx"
        );
        assert_eq!(
            default_name(&item, ExportFormat::Pdf),
            "instanal-chat-detailed-7.pdf"
        );
    }

    #[test]
    #[ignore = "writes sample files for manual inspection"]
    fn writes_sample_exports_for_manual_inspection() {
        let directory = PathBuf::from(std::env::var("INSTANAL_EXPORT_DIR").expect("dir"));
        std::fs::create_dir_all(&directory).unwrap();
        let item = record(
            "## Главное\n\nЗа период 1745 Reels.\n\n## Три цифры\n\n- 53% отправлено\n- 47% получено\n- 69% реакций на входящие",
        );
        let docx = directory.join("sample.docx");
        let pdf = directory.join("sample.pdf");
        write_docx(&item, &docx).unwrap();
        write_pdf(&item, &pdf).unwrap();
        println!("{}\n{}", docx.display(), pdf.display());
    }

    #[test]
    fn docx_and_pdf_are_written() {
        let item = record("## Главное\n\nКороткий вывод.\n\n- 10 Reels\n- 2 реакции");
        let xml = document_xml(&item);
        assert!(!xml.contains("deep_seek"));
        assert!(!xml.contains("detailed"));
        assert!(!xml.contains("2023"));
        let dir = std::env::temp_dir().join(format!(
            "instanal-export-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let docx = dir.join(default_name(&item, ExportFormat::Docx));
        write_docx(&item, &docx).unwrap();
        assert!(std::fs::metadata(&docx).unwrap().len() > 500);
        let pdf = dir.join(default_name(&item, ExportFormat::Pdf));
        match write_pdf(&item, &pdf) {
            Ok(()) => assert!(std::fs::metadata(&pdf).unwrap().len() > 500),
            // A headless Linux machine may have no TrueType font installed.
            Err(error) => assert_eq!(error, "export_font_unavailable"),
        }
        let _ = std::fs::remove_dir_all(dir);
    }
}
