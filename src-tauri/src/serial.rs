//! Port of `src/main/serial.ts`: find the LSM6DS3 sensor on whichever COM port
//! streams valid telemetry, send the start commands and forward every parsed
//! sample to the renderer as a `telemetry` event. Connection changes go out as
//! `status` events. All port I/O happens on one background thread; commands
//! from the renderer (tare) reach it through a channel.

use std::io::{self, Read};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use serialport::SerialPort;
use tauri::{AppHandle, Emitter};

use crate::parsing::parse_line;

const BAUD_RATE: u32 = 921_600; // firmware UART speed (PL2303 adapters cannot do 1 Mbaud)
const RECONNECT_DELAY: Duration = Duration::from_millis(3000);
const PROBE_TIMEOUT: Duration = Duration::from_millis(800); // sensor streams at ~104 Hz
const PROBE_MIN_VALID_LINES: u32 = 3;
/// A read returns as soon as any bytes arrive, so this only bounds how long a
/// queued command (tare) waits when the sensor is silent.
const READ_TIMEOUT: Duration = Duration::from_millis(20);
/// After this much silence, check whether the port has disappeared (unplugged).
const SILENCE_CHECK: Duration = Duration::from_secs(2);
/// Bytes without a newline before the buffer is thrown away (wrong baud rate, noise).
const MAX_LINE_BYTES: usize = 4096;

#[cfg(debug_assertions)]
const RAW_LOG_DURATION: Duration = Duration::from_millis(8000);
#[cfg(debug_assertions)]
const RAW_LOG_MAX_LINES: u32 = 60;

#[derive(Clone, Serialize)]
struct Status {
    connected: bool,
}

struct Shared {
    connected: AtomicBool,
    wake: Mutex<bool>,
    wake_cv: Condvar,
}

pub struct SerialManager {
    shared: Arc<Shared>,
    commands: Sender<String>,
}

impl SerialManager {
    pub fn start(app: AppHandle) -> Self {
        let shared = Arc::new(Shared {
            connected: AtomicBool::new(false),
            wake: Mutex::new(false),
            wake_cv: Condvar::new(),
        });
        let (commands, rx) = mpsc::channel();
        let thread_shared = shared.clone();
        thread::Builder::new()
            .name("serial".into())
            .spawn(move || run(app, thread_shared, rx))
            .expect("failed to start serial thread");
        Self { shared, commands }
    }

    pub fn is_connected(&self) -> bool {
        self.shared.connected.load(Ordering::Relaxed)
    }

    /// Queue a command line for the sensor; dropped when no sensor is connected.
    pub fn send(&self, cmd: &str) {
        if self.is_connected() {
            let _ = self.commands.send(cmd.to_owned());
        }
    }

    /// Skip the reconnect delay and search for the sensor now.
    pub fn connect_now(&self) {
        if self.is_connected() {
            return;
        }
        *self.shared.wake.lock().unwrap() = true;
        self.shared.wake_cv.notify_one();
    }
}

fn run(app: AppHandle, shared: Arc<Shared>, commands: Receiver<String>) {
    let mut last_path: Option<String> = None;
    loop {
        // A connect click while a search is already running is ignored, as in the Electron build.
        *shared.wake.lock().unwrap() = false;

        if let Some((port, path, lines)) = find_sensor(last_path.as_deref()) {
            last_path = Some(path.clone());
            stream(&app, &shared, port, &path, lines, &commands);
        }
        set_status(&app, &shared, false);

        let guard = shared.wake.lock().unwrap();
        let (mut woken, _) = shared
            .wake_cv
            .wait_timeout_while(guard, RECONNECT_DELAY, |w| !*w)
            .unwrap();
        *woken = false;
    }
}

fn set_status(app: &AppHandle, shared: &Shared, connected: bool) {
    if shared.connected.swap(connected, Ordering::Relaxed) != connected {
        let _ = app.emit("status", Status { connected });
    }
}

/// The COM number changes with the USB socket, so try every port, the last good one first.
fn find_sensor(last: Option<&str>) -> Option<(Box<dyn SerialPort>, String, LineBuffer)> {
    let ports = match serialport::available_ports() {
        Ok(p) => p,
        Err(e) => {
            eprintln!("[serial] port list error: {e}");
            return None;
        }
    };
    let mut paths: Vec<String> = ports.into_iter().map(|p| p.port_name).collect();
    if paths.is_empty() {
        return None;
    }
    println!("[serial] enumerated {} port(s): {}", paths.len(), paths.join(", "));

    if let Some(i) = last.and_then(|l| paths.iter().position(|p| p == l)) {
        let p = paths.remove(i);
        paths.insert(0, p);
    }

    for path in &paths {
        if let Some((port, lines)) = probe(path) {
            return Some((port, path.clone(), lines));
        }
    }
    println!("[serial] no sensor found on {} @ {BAUD_RATE} baud", paths.join(", "));
    None
}

/// Open a port and keep it once it delivers valid telemetry lines; otherwise close it.
fn probe(path: &str) -> Option<(Box<dyn SerialPort>, LineBuffer)> {
    println!("[serial] probing {path} @ {BAUD_RATE} baud");
    // Raise DTR and RTS like Node's serialport does on open: USB CDC sensors
    // only stream once the host signals it is ready (serialport-rs leaves DTR low on Windows).
    let mut port = match serialport::new(path, BAUD_RATE)
        .timeout(READ_TIMEOUT)
        .dtr_on_open(true)
        .open()
    {
        Ok(p) => p,
        Err(e) => {
            eprintln!("[serial] open error on {path}: {e}");
            return None;
        }
    };
    let _ = port.write_request_to_send(true);

    let deadline = Instant::now() + PROBE_TIMEOUT;
    let mut lines = LineBuffer::default();
    let mut valid = 0;
    let mut buf = [0u8; 1024];
    while Instant::now() < deadline {
        match port.read(&mut buf) {
            Ok(n) => lines.extend(&buf[..n]),
            Err(e) if e.kind() == io::ErrorKind::TimedOut => continue,
            Err(e) => {
                eprintln!("[serial] read error on {path}: {e}");
                return None;
            }
        }
        while let Some(line) = lines.next_line() {
            if parse_line(&line).is_some() {
                valid += 1;
                if valid >= PROBE_MIN_VALID_LINES {
                    return Some((port, lines));
                }
            }
        }
    }
    None
}

/// Forward telemetry until the port fails or disappears.
fn stream(
    app: &AppHandle,
    shared: &Shared,
    mut port: Box<dyn SerialPort>,
    path: &str,
    mut lines: LineBuffer,
    commands: &Receiver<String>,
) {
    while commands.try_recv().is_ok() {} // stale commands from before this connection
    println!("[serial] sensor found on {path} - sending init commands");
    set_status(app, shared, true);
    for cmd in ["start 104", "gz"] {
        if let Err(e) = write_line(&mut *port, cmd) {
            eprintln!("[serial] write error on {path}: {e}");
            return;
        }
    }

    #[cfg(debug_assertions)]
    let (raw_start, mut raw_count) = (Instant::now(), 0u32);

    let mut buf = [0u8; 4096];
    let mut last_data = Instant::now();
    let mut last_check = Instant::now();
    loop {
        while let Ok(cmd) = commands.try_recv() {
            if let Err(e) = write_line(&mut *port, &cmd) {
                eprintln!("[serial] write error on {path}: {e}");
                return;
            }
        }

        while let Some(line) = lines.next_line() {
            let frame = parse_line(&line);

            #[cfg(debug_assertions)]
            if raw_count < RAW_LOG_MAX_LINES && raw_start.elapsed() < RAW_LOG_DURATION {
                let parsed = match &frame {
                    Some(f) => format!("-> parsed ok (roll={:.3}, pitch={:.3})", f.roll, f.pitch),
                    None => "-> PARSE FAIL".into(),
                };
                println!("[serial +{:.3}s] raw: {}  {parsed}", raw_start.elapsed().as_secs_f64(), line.trim());
                raw_count += 1;
            }

            if let Some(frame) = frame {
                let _ = app.emit("telemetry", frame);
            }
        }

        match port.read(&mut buf) {
            Ok(n) if n > 0 => {
                lines.extend(&buf[..n]);
                last_data = Instant::now();
            }
            Ok(_) => {}
            Err(e) if e.kind() == io::ErrorKind::TimedOut => {}
            Err(e) => {
                eprintln!("[serial] read error on {path}: {e}");
                return;
            }
        }

        if last_data.elapsed() > SILENCE_CHECK && last_check.elapsed() > SILENCE_CHECK {
            last_check = Instant::now();
            let present = serialport::available_ports()
                .map(|ports| ports.iter().any(|p| p.port_name == path))
                .unwrap_or(true);
            if !present {
                println!("[serial] {path} disappeared");
                return;
            }
        }
    }
}

fn write_line(port: &mut dyn SerialPort, cmd: &str) -> io::Result<()> {
    port.write_all(format!("{cmd}\n").as_bytes())?;
    port.flush()
}

/// Splits the byte stream into `\n`-terminated lines (like ReadlineParser).
#[derive(Default)]
struct LineBuffer {
    bytes: Vec<u8>,
}

impl LineBuffer {
    fn extend(&mut self, data: &[u8]) {
        self.bytes.extend_from_slice(data);
    }

    fn next_line(&mut self) -> Option<String> {
        match self.bytes.iter().position(|&b| b == b'\n') {
            Some(i) => {
                let line = String::from_utf8_lossy(&self.bytes[..i]).into_owned();
                self.bytes.drain(..=i);
                Some(line)
            }
            None => {
                if self.bytes.len() > MAX_LINE_BYTES {
                    self.bytes.clear();
                }
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::LineBuffer;

    #[test]
    fn splits_lines_across_chunks() {
        let mut b = LineBuffer::default();
        b.extend(b"1,2,3");
        assert_eq!(b.next_line(), None);
        b.extend(b",4,5,6\r\n7,8");
        assert_eq!(b.next_line().as_deref(), Some("1,2,3,4,5,6\r"));
        assert_eq!(b.next_line(), None);
        b.extend(b"\n");
        assert_eq!(b.next_line().as_deref(), Some("7,8"));
    }
}
