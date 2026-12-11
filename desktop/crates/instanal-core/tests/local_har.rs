use std::{env, fs::File, io::BufReader};

use instanal_core::har::inspect_har;

#[test]
#[ignore = "requires a private file specified via INSTANAL_TEST_HAR; never commit it"]
fn inspects_private_har_without_logging_contents() {
    let path = env::var_os("INSTANAL_TEST_HAR").expect("set INSTANAL_TEST_HAR to a local HAR path");
    let file = File::open(path).expect("local HAR must be readable");
    let report = inspect_har(BufReader::new(file)).expect("local file must have a HAR structure");
    assert!(report.websocket_entries > 0);
    println!("{}", serde_json::to_string_pretty(&report).unwrap());
}
