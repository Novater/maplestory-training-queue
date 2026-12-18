//! Overlay sign-in hand-off. Google doesn't allow sign-in inside an embedded web view,
//! so the overlay opens the system browser and waits on a loopback port. When sign-in
//! finishes, the server redirects the browser to `http://127.0.0.1:<port>/done?token=…`
//! (or `?error=…`), and this crate reads that one request.

use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

#[derive(Debug, PartialEq, Eq)]
pub enum Outcome {
    Token(String),
    Error(String),
}

/// A listener on a random loopback port.
pub struct Loopback {
    listener: TcpListener,
}

impl Loopback {
    pub fn bind() -> std::io::Result<Self> {
        let listener = TcpListener::bind("127.0.0.1:0")?;
        listener.set_nonblocking(true)?;
        Ok(Self { listener })
    }

    pub fn port(&self) -> u16 {
        self.listener.local_addr().map(|a| a.port()).unwrap_or(0)
    }

    /// Waits for the browser's redirect, answering any other request (favicon) with 404.
    pub fn wait(&self, timeout: Duration) -> Outcome {
        let deadline = Instant::now() + timeout;
        while Instant::now() < deadline {
            match self.listener.accept() {
                Ok((stream, _)) => {
                    if let Some(outcome) = handle(stream) {
                        return outcome;
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(Duration::from_millis(50))
                }
                Err(e) => return Outcome::Error(format!("listener: {e}")),
            }
        }
        Outcome::Error("sign_in_timeout".into())
    }
}

fn handle(mut stream: TcpStream) -> Option<Outcome> {
    let _ = stream.set_nonblocking(false);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let mut line = String::new();
    BufReader::new(&stream).read_line(&mut line).ok()?;
    let target = line.split_whitespace().nth(1)?.to_string();
    let outcome = parse_target(&target);
    let (status, body) = match &outcome {
        Some(Outcome::Token(_)) => ("200 OK", PAGE_OK),
        Some(Outcome::Error(_)) => ("200 OK", PAGE_ERR),
        None => ("404 Not Found", ""),
    };
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.flush();
    outcome
}

/// Reads `/done?token=…` or `/done?error=…`.
pub fn parse_target(target: &str) -> Option<Outcome> {
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    if path != "/done" {
        return None;
    }
    let mut token = None;
    let mut error = None;
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        match k {
            "token" => token = Some(percent_decode(v)),
            "error" => error = Some(percent_decode(v)),
            _ => {}
        }
    }
    match (token, error) {
        (Some(t), _) if valid_token(&t) => Some(Outcome::Token(t)),
        (_, Some(e)) => Some(Outcome::Error(e)),
        _ => Some(Outcome::Error("sign_in_failed".into())),
    }
}

/// Session tokens are `<base64url>.<base64url>`.
fn valid_token(t: &str) -> bool {
    let ok = |c: char| c.is_ascii_alphanumeric() || c == '-' || c == '_';
    let mut parts = t.split('.');
    matches!((parts.next(), parts.next(), parts.next()), (Some(a), Some(b), None) if !a.is_empty() && !b.is_empty() && a.chars().all(ok) && b.chars().all(ok))
        && t.len() < 4096
}

pub fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3])
                .ok()
                .and_then(|h| u8::from_str_radix(h, 16).ok());
            if let Some(v) = hex {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(if b == b'+' { b' ' } else { b });
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Encodes a query value (invite codes, dev names) for the sign-in URL.
pub fn percent_encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// The URL the browser opens to start sign-in.
pub fn start_url(
    api_base: &str,
    provider: &str,
    invite: &str,
    dev_name: &str,
    port: u16,
) -> Result<String, String> {
    let base = api_base.trim_end_matches('/');
    if !(base.starts_with("https://")
        || base.starts_with("http://localhost")
        || base.starts_with("http://127.0.0.1"))
    {
        return Err("bad_api_base".into());
    }
    let mut url = match provider {
        "google" | "discord" => format!("{base}/auth/{provider}/start?client=overlay&port={port}"),
        "dev" => format!(
            "{base}/auth/dev?client=overlay&port={port}&name={}",
            percent_encode(dev_name)
        ),
        _ => return Err("bad_provider".into()),
    };
    if !invite.trim().is_empty() {
        url.push_str("&invite=");
        url.push_str(&percent_encode(invite.trim()));
    }
    Ok(url)
}

const PAGE_OK: &str = "<!doctype html><meta charset=utf-8><title>Signed in</title><body style=\"font:16px Roboto,system-ui,sans-serif;padding:48px;color:#222\"><h1 style=\"font-weight:500\">You’re signed in</h1><p>Go back to the overlay. You can close this tab.</p>";
const PAGE_ERR: &str = "<!doctype html><meta charset=utf-8><title>Sign-in didn’t work</title><body style=\"font:16px Roboto,system-ui,sans-serif;padding:48px;color:#222\"><h1 style=\"font-weight:500\">Sign-in didn’t work</h1><p>Go back to the overlay to see why and try again.</p>";

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn parses_token_and_errors() {
        assert_eq!(
            parse_target("/done?token=abc-_1.def"),
            Some(Outcome::Token("abc-_1.def".into()))
        );
        assert_eq!(
            parse_target("/done?error=invite_required"),
            Some(Outcome::Error("invite_required".into()))
        );
        assert_eq!(
            parse_target("/done?token=not%20valid"),
            Some(Outcome::Error("sign_in_failed".into()))
        );
        assert_eq!(parse_target("/favicon.ico"), None);
    }

    #[test]
    fn decodes_and_encodes() {
        assert_eq!(percent_decode("a%2Eb%3d+c"), "a.b= c");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_encode("K7Q2 XM"), "K7Q2%20XM");
    }

    #[test]
    fn builds_start_urls() {
        assert_eq!(
            start_url("https://q.example.com/", "google", "k7q2xmpa", "", 4567).unwrap(),
            "https://q.example.com/auth/google/start?client=overlay&port=4567&invite=k7q2xmpa"
        );
        assert!(start_url("http://evil.example.com", "google", "", "", 1).is_err());
        assert!(start_url("https://q.example.com", "facebook", "", "", 1).is_err());
        assert!(start_url("http://localhost:8787", "dev", "", "ann", 9)
            .unwrap()
            .contains("name=ann"));
    }

    #[test]
    fn receives_the_redirect() {
        let lb = Loopback::bind().unwrap();
        let port = lb.port();
        let t = std::thread::spawn(move || {
            // A stray favicon request first, then the real redirect.
            for path in ["/favicon.ico", "/done?token=aaa.bbb"] {
                let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
                write!(s, "GET {path} HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
                let mut buf = String::new();
                let _ = s.read_to_string(&mut buf);
                if path.starts_with("/done") {
                    assert!(buf.contains("You’re signed in"));
                }
            }
        });
        assert_eq!(
            lb.wait(Duration::from_secs(5)),
            Outcome::Token("aaa.bbb".into())
        );
        t.join().unwrap();
    }

    #[test]
    fn times_out() {
        let lb = Loopback::bind().unwrap();
        assert_eq!(
            lb.wait(Duration::from_millis(120)),
            Outcome::Error("sign_in_timeout".into())
        );
    }
}
