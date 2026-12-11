//! Save a self-contained HTML report.

use std::{fs, path::Path};

const MAX_NAME_LENGTH: usize = 120;

fn safe_name(raw: &str) -> String {
    let sanitized: String = raw
        .chars()
        .map(|value| {
            if value.is_alphanumeric() || matches!(value, '-' | '_' | '.') {
                value
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = sanitized.trim_matches('-');
    let named = if trimmed.is_empty() {
        "instanal-report"
    } else {
        trimmed
    };
    let with_extension = if named.to_ascii_lowercase().ends_with(".html") {
        named.to_owned()
    } else {
        format!("{named}.html")
    };
    with_extension.chars().take(MAX_NAME_LENGTH).collect()
}

pub fn save(html: &str, destination: &Path) -> Result<(), String> {
    fs::write(destination, html).map_err(|_| "report_write_failed".to_owned())
}

pub fn suggested_name(name: &str) -> String {
    safe_name(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_safe_and_have_an_html_extension() {
        assert_eq!(safe_name("Анализ чата с Ником"), "Анализ-чата-с-Ником.html");
        assert_eq!(safe_name("report-2026"), "report-2026.html");
        let traversal = safe_name("../../secret");
        assert!(!traversal.contains('/'));
        assert!(!traversal.contains('\\'));
        assert!(traversal.ends_with(".html"));
    }

    #[test]
    fn saves_a_report_to_the_selected_path() {
        let directory = std::env::temp_dir().join(format!(
            "instanal-report-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&directory).unwrap();
        let path = directory.join(safe_name("sample"));
        save("<html>ok</html>", &path).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "<html>ok</html>");
        fs::remove_dir_all(directory).unwrap();
    }
}
