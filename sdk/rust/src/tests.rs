use super::*;
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;

const SKILL: &str = "org.example.lookup.v1";

fn peer(origin: &str) -> Peer {
    Peer::new(origin, "disposable-local-fixture-only")
}

#[test]
fn response_content_type() {
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    let client = transport::client(Duration::from_secs(3)).unwrap();
    for mime in ["application/json", "application/a2a+json"] {
        for (value, valid) in [
            (mime.to_owned(), true),
            (format!("{mime};charset=UTF-8"), true),
            (
                format!("{} ;\tCharset = \"utf-8\"", mime.to_ascii_uppercase()),
                true,
            ),
            (format!("{mime}; charset=iso-8859-1"), false),
            (mime.replacen('i', "İ", 1), false),
            (format!("{mime}; charset=utf-8; charset=utf-8"), false),
            (format!("{mime}; charset=utf-8; charset=utf-16"), false),
            (format!("{mime}; charset*=utf-8''utf-8"), false),
            (format!("{mime}; profile=other"), false),
            (format!("{mime};"), false),
            (format!("{mime}\r\nContent-Type: {mime}"), false),
        ] {
            let server = TcpListener::bind("127.0.0.1:0").unwrap();
            let p = peer(&format!("http://{}", server.local_addr().unwrap()));
            let reply = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {value}\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{{}}"
            );
            let worker = std::thread::spawn(move || {
                let (mut stream, _) = server.accept().unwrap();
                for line in BufReader::new(&stream).lines() {
                    if line.unwrap().is_empty() {
                        break;
                    }
                }
                stream.write_all(reply.as_bytes()).unwrap();
            });
            let body = (mime != "application/json").then(Vec::new);
            let got = transport::exchange(&client, &p, body);
            worker.join().unwrap();
            assert_eq!(got.is_some(), valid, "Content-Type {value:?}");
        }
    }
}

fn offer() -> Value {
    json!({"op":"offer","inReplyTo":Uuid::new_v4().to_string(),"offerId":Uuid::new_v4().to_string(),
           "skill":SKILL,"locale":"en","effect":"read","priceMicros":0.0,
           "retentionSeconds":0.0,"etaMs":100.0,"requiredContext":["district"],
           "expiresAt":SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs()+60})
}

#[test]
fn pin_origins_and_credentials() {
    for origin in ["https://a.example:8001", "https://[2001:db8::1]"] {
        assert!(transport::valid_peer(&peer(origin), false));
    }
    for origin in [
        "https://user@a.example",
        "https://A.example",
        "https://a.example:443",
        "https://a.example/",
        "http://localhost:8000",
        "https://a.example?x",
        "https://a..example",
    ] {
        assert!(!transport::valid_peer(&peer(origin), true));
    }
    assert!(transport::valid_peer(&peer("http://127.0.0.1:2020"), true));
    assert!(!transport::valid_peer(
        &peer("http://127.0.0.1:2020"),
        false
    ));
    assert!(Router::new(
        vec![peer("https://one.example"), peer("https://two.example")],
        Options::default()
    )
    .is_err());
}

#[test]
fn reject_ambiguous_documents() {
    for b in [
        r#"{"a":{"x":1,"\u0078":2}}"#,
        r#"{"n":9007199254740992}"#,
        r#"{"x":"\ud800"}"#,
        "[]",
        "{}{}",
    ] {
        assert!(wire::decode(b.as_bytes()).is_none())
    }
    let nested = format!("{{\"k\":{}{} }}", "[".repeat(65), "]".repeat(65));
    assert!(wire::decode(nested.as_bytes()).is_none());
    assert!(wire::decode(&vec![b' '; wire::LIMIT + 1]).is_none());
    let v = wire::decode(br#"{"x":"\ud83c\udf33"}"#).unwrap();
    assert_eq!(v["x"], "🌳");
}

#[test]
fn closed_offers_with_integral_doubles() {
    let q = offer();
    let policy = Policy::default();
    assert!(wire::offer(q.clone(), SKILL, &policy).is_some());
    for (key, value) in [
        ("extra", json!(1)),
        ("priceMicros", json!(true)),
        ("etaMs", json!(1.1)),
        ("expiresAt", json!(1)),
        ("requiredContext", json!(["a", "a"])),
        ("effect", json!("write")),
    ] {
        let mut bad = q.clone();
        bad[key] = value;
        assert!(wire::offer(bad, SKILL, &policy).is_none());
    }
}

#[test]
fn atomic_one_shot_claim() {
    let home = Router::new(vec![peer("https://one.example")], Options::default()).unwrap();
    let mut q = wire::offer(offer(), SKILL, &Policy::default()).unwrap();
    let winners = std::thread::scope(|s| {
        let jobs: Vec<_> = (0..32)
            .map(|_| s.spawn(|| home.claim(&home.peers[0], &q)))
            .collect();
        jobs.into_iter()
            .map(|h| h.join().unwrap())
            .filter(Result::is_ok)
            .count()
    });
    assert_eq!(winners, 1);
    assert_eq!(home.claim(&home.peers[0], &q), Err(Error::Replay));
    q.expires_at = 1;
    assert_eq!(home.claim(&home.peers[0], &q), Err(Error::Expired));
}

#[test]
fn empty_skill_list_and_missing_approval_stop_locally() {
    let mut p = peer("https://one.example");
    p.skills = Some(vec![]);
    let home = Router::new(vec![p], Options::default()).unwrap();
    let mut policy = Policy::default();
    let input = json!({"query":"Seoul"});
    let memory = json!({});
    assert!(matches!(
        home.delegate(SKILL, &input, &memory, &policy, None),
        Err(Error::NoRoute)
    ));
    policy.effect = "write".into();
    assert!(matches!(
        home.delegate(SKILL, &input, &memory, &policy, None),
        Err(Error::ApprovalRequired)
    ));
}
