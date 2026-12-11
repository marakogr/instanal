use std::process::Command;

#[test]
fn help_is_available_without_opening_a_file() {
    let output = Command::new(env!("CARGO_BIN_EXE_instanal-cli"))
        .arg("--help")
        .output()
        .unwrap();
    assert!(output.status.success());
    assert!(String::from_utf8_lossy(&output.stdout).contains("inspect-har"));
}

#[test]
fn missing_arguments_are_errors() {
    let output = Command::new(env!("CARGO_BIN_EXE_instanal-cli"))
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
}

#[test]
fn unreadable_path_is_not_reflected_in_error_output() {
    let output = Command::new(env!("CARGO_BIN_EXE_instanal-cli"))
        .args(["inspect-har", "SYNTHETIC_PRIVATE_PATH/not-present.json"])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(!String::from_utf8_lossy(&output.stderr).contains("SYNTHETIC_PRIVATE_PATH"));
}
