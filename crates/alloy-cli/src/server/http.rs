//! A small HTTP/1.1 and WebSocket endpoint for one local browser session.
use super::{hash, lock, Client, Workspace};
use alloy_engine::parse_json;
use std::{
    io::{self, BufRead, BufReader, Read, Write},
    net::{Shutdown, TcpStream},
    sync::{mpsc, Arc},
    thread,
    time::Duration,
};

const HEAD_LIMIT: u64 = 16 * 1024;

struct Request {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
}

impl Request {
    fn read(reader: &mut impl BufRead) -> Option<Self> {
        let mut head = reader.take(HEAD_LIMIT);
        let mut line = || {
            let mut text = String::new();
            head.read_line(&mut text).ok()?;
            // A missing line ending means the request was cut off or too long.
            text.strip_suffix('\n')
                .map(|line| line.trim_end_matches('\r').to_string())
        };
        let first = line()?;
        let mut parts = first.split(' ');
        let (method, path, version) = (parts.next()?, parts.next()?, parts.next()?);
        if parts.next().is_some() || version != "HTTP/1.1" {
            return None;
        }
        let mut headers = Vec::new();
        loop {
            let line = line()?;
            if line.is_empty() {
                break;
            }
            let (name, value) = line.split_once(':')?;
            headers.push((name.to_ascii_lowercase(), value.trim().to_string()));
        }
        Some(Self {
            method: method.into(),
            path: path.into(),
            headers,
        })
    }

    /// A header that appears once. Repeated security headers are ambiguous.
    fn header(&self, name: &str) -> Option<&str> {
        let mut found = self.headers.iter().filter(|(key, _)| key == name);
        let value = found.next()?;
        found.next().is_none().then_some(value.1.as_str())
    }

    fn has(&self, name: &str) -> bool {
        self.headers.iter().any(|(key, _)| key == name)
    }

    /// Reject other sites, including names that resolve to this address.
    fn local(&self, origin: &str) -> bool {
        self.header("host")
            .is_some_and(|host| origin == format!("http://{host}"))
            && (!self.has("origin") || self.header("origin") == Some(origin))
    }
}

/// Compare every byte so that timing does not reveal a matching prefix.
fn matches(given: Option<&str>, expected: &str) -> bool {
    given.is_some_and(|given| {
        given.len() == expected.len()
            && given
                .bytes()
                .zip(expected.bytes())
                .fold(0, |difference, (a, b)| difference | (a ^ b))
                == 0
    })
}

fn reason(code: u16) -> &'static str {
    match code {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        409 => "Conflict",
        411 => "Length Required",
        413 => "Payload Too Large",
        503 => "Service Unavailable",
        _ => "Error",
    }
}

fn respond(
    stream: &mut TcpStream,
    origin: &str,
    code: u16,
    kind: &str,
    body: &[u8],
) -> io::Result<()> {
    let socket = origin.replacen("http", "ws", 1);
    let head = format!(
        "HTTP/1.1 {code} {}\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; connect-src 'self' {socket}; frame-ancestors 'none'; base-uri 'none'\r\n\r\n",
        reason(code),
        body.len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(body)
}

pub fn handle(workspace: &Arc<Workspace>, mut stream: TcpStream) -> io::Result<()> {
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    stream.set_write_timeout(Some(Duration::from_secs(10)))?;
    let mut reader = BufReader::new(stream.try_clone()?);
    let origin = &workspace.origin;
    let Some(request) = Request::read(&mut reader) else {
        return respond(&mut stream, origin, 400, "text/plain", b"");
    };
    if request.has("upgrade") {
        return socket(workspace, &request, reader, stream);
    }
    let html = "text/html; charset=utf-8";
    if request.local(origin) && request.path == "/" && request.method == "GET" {
        return respond(&mut stream, origin, 200, html, &workspace.html);
    }
    let (code, body) = api(workspace, &request, &mut reader);
    respond(
        &mut stream,
        origin,
        code,
        "application/json",
        body.as_bytes(),
    )?;
    if code >= 400 {
        // Closing with unread input can reset the connection before the
        // client reads the answer.
        stream.shutdown(Shutdown::Write)?;
        io::copy(&mut reader.take(1 << 20), &mut io::sink())?;
    }
    Ok(())
}

fn api(workspace: &Arc<Workspace>, request: &Request, reader: &mut impl Read) -> (u16, String) {
    let empty = |code| (code, String::new());
    if !request.local(&workspace.origin) {
        return empty(403);
    }
    let patch = request.path == "/patch";
    if !patch && request.path != "/api" {
        return empty(404);
    }
    let bearer = request
        .header("authorization")
        .and_then(|value| value.strip_prefix("Bearer "));
    if !matches(bearer, &workspace.token) {
        return empty(401);
    }
    if request.method == "GET" && !patch {
        return (200, workspace.current(&lock(&workspace.state)));
    }
    if request.method != "POST" {
        return empty(405);
    }
    let length = request
        .header("content-length")
        .and_then(|value| value.parse::<usize>().ok());
    let Some(length) = length.filter(|_| !request.has("transfer-encoding")) else {
        return empty(411);
    };
    if length > if patch { 65536 } else { 1024 } {
        return empty(413);
    }
    let mut body = vec![0; length];
    if reader.read_exact(&mut body).is_err() {
        return empty(400);
    }
    let Ok(body) = String::from_utf8(body) else {
        return empty(400);
    };
    let parsed = parse_json(&body, 0);
    if patch {
        return match parsed {
            Ok(request) => workspace.patch(&request.raw),
            Err(_) => empty(400),
        };
    }
    if let Ok(request) = &parsed {
        let kind = request.find("type").and_then(|kind| kind.text().ok());
        if matches!(kind, Some("inspect" | "orbit")) {
            return workspace.inspect(&request.raw);
        }
    }
    workspace.dispatch(&body)
}

/// One final frame, as sent by the server.
pub fn frame(opcode: u8, data: &[u8]) -> Vec<u8> {
    let mut frame = vec![opcode];
    match data.len() {
        size @ 0..=125 => frame.push(size as u8),
        size @ 126..=65535 => {
            frame.push(126);
            frame.extend((size as u16).to_be_bytes());
        }
        size => {
            frame.push(127);
            frame.extend((size as u64).to_be_bytes());
        }
    }
    frame.extend(data);
    frame
}

fn socket(
    workspace: &Arc<Workspace>,
    request: &Request,
    mut reader: BufReader<TcpStream>,
    mut stream: TcpStream,
) -> io::Result<()> {
    let websocket = request
        .header("upgrade")
        .is_some_and(|value| value.eq_ignore_ascii_case("websocket"));
    let key = request.header("sec-websocket-key").filter(|key| {
        key.len() == 24
            && key.ends_with("==")
            && key[..22]
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/'))
    });
    let (Some(key), true) = (
        key,
        websocket
            && request.local(&workspace.origin)
            && request.has("origin")
            && request.method == "GET"
            && request.path == "/events"
            && request.header("sec-websocket-version") == Some("13")
            && matches(request.header("sec-websocket-protocol"), &workspace.token),
    ) else {
        return Ok(());
    };
    let accept = hash::sha1(format!("{key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11").as_bytes());
    write!(
        stream,
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\nSec-WebSocket-Protocol: {}\r\n\r\n",
        hash::base64(&accept),
        workspace.token
    )?;
    stream.set_read_timeout(None)?;
    let (sender, receiver) = mpsc::sync_channel::<Arc<Vec<u8>>>(16);
    let id = {
        // Register and send the current event together, so none is missed.
        let mut state = lock(&workspace.state);
        let message = frame(0x81, workspace.current(&state).as_bytes());
        let _ = sender.try_send(message.into());
        state.joined += 1;
        let id = state.joined;
        state.clients.push(Client {
            id,
            sender: sender.clone(),
            stream: stream.try_clone()?,
        });
        id
    };
    let mut output = stream.try_clone()?;
    let writer = thread::spawn(move || {
        for message in receiver {
            if output.write_all(&message).is_err() {
                break;
            }
        }
        let _ = output.shutdown(Shutdown::Both);
    });
    let _ = receive(workspace, &mut reader, &sender);
    lock(&workspace.state)
        .clients
        .retain(|client| client.id != id);
    // With both senders gone, the writer flushes what is queued and closes.
    drop(sender);
    let _ = writer.join();
    Ok(())
}

/// Commands fit in one short, masked text frame. Refuse extensions,
/// fragmentation and larger payloads before reading their contents.
fn receive(
    workspace: &Arc<Workspace>,
    reader: &mut impl Read,
    sender: &mpsc::SyncSender<Arc<Vec<u8>>>,
) -> io::Result<()> {
    loop {
        let mut head = [0; 2];
        reader.read_exact(&mut head)?;
        let [opcode, size] = head;
        let size = usize::from(size).wrapping_sub(128);
        if size > 125 || !matches!(opcode, 0x81 | 0x88 | 0x89 | 0x8a) {
            return Ok(());
        }
        let mut mask = [0; 4];
        reader.read_exact(&mut mask)?;
        let mut data = vec![0; size];
        reader.read_exact(&mut data)?;
        for (i, byte) in data.iter_mut().enumerate() {
            *byte ^= mask[i % 4];
        }
        let reply = match opcode {
            0x88 => {
                let _ = sender.try_send(frame(0x88, b"").into());
                return Ok(());
            }
            0x89 => Some(frame(0x8a, &data)),
            0x81 => {
                let (code, event) = workspace.dispatch(&String::from_utf8_lossy(&data));
                (code != 200).then(|| frame(0x81, event.as_bytes()))
            }
            _ => None,
        };
        if let Some(reply) = reply {
            if sender.try_send(reply.into()).is_err() {
                return Ok(());
            }
        }
    }
}
