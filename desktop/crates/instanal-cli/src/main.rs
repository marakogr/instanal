use std::{env, fs::File, io::BufReader, path::PathBuf, process::ExitCode};

use instanal_core::{archive::parse_har, metrics::Period, store::Store};

fn main() -> ExitCode {
    match run() {
        Ok(code) => code,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<ExitCode, String> {
    let args = env::args().skip(1).collect::<Vec<_>>();
    if args.len() == 1 && matches!(args[0].as_str(), "--help" | "-h") {
        println!(
            "Usage:
  instanal-cli inspect-har <file.har|file.json>
  instanal-cli list-har <file>
  instanal-cli import-har <file> --db <database.sqlite> --conversation <id> [--conversation <id>...]
  instanal-cli list-conversations --db <database.sqlite>
  instanal-cli dashboard --db <database.sqlite> --conversation <id> [--last3]
  instanal-cli messages --db <database.sqlite> --conversation <id> [--page <n>] [--page-size <n>]"
        );
        return Ok(ExitCode::SUCCESS);
    }
    if args.len() == 2 && args[0] == "inspect-har" {
        return inspect(&args[1]);
    }
    if args.len() == 2 && args[0] == "list-har" {
        let archive = open_har(&args[1])?;
        print_json(&archive.previews())?;
        return Ok(ExitCode::SUCCESS);
    }
    if args.first().is_some_and(|value| value == "import-har") {
        return import(&args);
    }
    if args
        .first()
        .is_some_and(|value| value == "list-conversations")
    {
        let db = flag(&args, "--db").ok_or("missing --db")?;
        let store = Store::open(&path(db)).map_err(|error| error.to_string())?;
        print_json(&store.conversations().map_err(|error| error.to_string())?)?;
        return Ok(ExitCode::SUCCESS);
    }
    if args.first().is_some_and(|value| value == "dashboard") {
        let db = flag(&args, "--db").ok_or("missing --db")?;
        let id = flag(&args, "--conversation").ok_or("missing --conversation")?;
        let period = if args.iter().any(|value| value == "--last3") {
            Period::Last3
        } else {
            Period::All
        };
        let timezone = flag(&args, "--timezone").unwrap_or("UTC");
        let store = Store::open(&path(db)).map_err(|error| error.to_string())?;
        print_json(
            &store
                .dashboard(
                    id,
                    period,
                    timezone,
                    instanal_core::metrics::Granularity::Month,
                )
                .map_err(|error| error.to_string())?,
        )?;
        return Ok(ExitCode::SUCCESS);
    }
    if args.first().is_some_and(|value| value == "messages") {
        let db = flag(&args, "--db").ok_or("missing --db")?;
        let id = flag(&args, "--conversation").ok_or("missing --conversation")?;
        let page = flag(&args, "--page")
            .map(|value| value.parse::<usize>())
            .transpose()
            .map_err(|_| "invalid --page")?
            .unwrap_or(1);
        let size = flag(&args, "--page-size")
            .map(|value| value.parse::<usize>())
            .transpose()
            .map_err(|_| "invalid --page-size")?
            .unwrap_or(25);
        let store = Store::open(&path(db)).map_err(|error| error.to_string())?;
        print_json(
            &store
                .message_page(id, page, size)
                .map_err(|error| error.to_string())?,
        )?;
        return Ok(ExitCode::SUCCESS);
    }
    Err("unknown command; run with --help".to_owned())
}

fn inspect(file: &str) -> Result<ExitCode, String> {
    let file = File::open(file).map_err(|_| "cannot open input file".to_owned())?;
    match instanal_core::har::inspect_har(BufReader::new(file)) {
        Ok(report) => {
            print_json(&report)?;
            Ok(
                if report.status == instanal_core::har::InspectionStatus::MessageEventsFound {
                    ExitCode::SUCCESS
                } else {
                    ExitCode::from(2)
                },
            )
        }
        Err(error) => Err(format!("HAR inspection failed: {error}")),
    }
}

fn import(args: &[String]) -> Result<ExitCode, String> {
    let file = args.get(1).ok_or("missing HAR file")?;
    let db = flag(args, "--db").ok_or("missing --db")?;
    let mut ids: Vec<&str> = Vec::new();
    let mut index = 2;
    while index < args.len() {
        if args[index] == "--conversation" {
            ids.push(args.get(index + 1).ok_or("missing conversation id")?);
            index += 2;
        } else {
            index += 1;
        }
    }
    if ids.is_empty() {
        return Err("select at least one --conversation".to_owned());
    }
    let archive = open_har(file)?;
    let mut store = Store::open(&path(db)).map_err(|error| error.to_string())?;
    let selected = ids.into_iter().map(str::to_owned).collect::<Vec<_>>();
    print_json(
        &store
            .import(&archive, &selected)
            .map_err(|error| error.to_string())?,
    )?;
    Ok(ExitCode::SUCCESS)
}

fn open_har(file: &str) -> Result<instanal_core::archive::Archive, String> {
    let file = File::open(file).map_err(|_| "cannot open input file".to_owned())?;
    parse_har(BufReader::new(file)).map_err(|error| format!("invalid HAR: {error}"))
}

fn flag<'a>(args: &'a [String], name: &str) -> Option<&'a str> {
    let index = args.iter().position(|value| value == name)?;
    args.get(index + 1).map(String::as_str)
}

fn path(value: &str) -> PathBuf {
    PathBuf::from(value)
}

fn print_json(value: &impl serde::Serialize) -> Result<(), String> {
    serde_json::to_writer_pretty(std::io::stdout(), value)
        .map_err(|_| "cannot write output".to_owned())
}
