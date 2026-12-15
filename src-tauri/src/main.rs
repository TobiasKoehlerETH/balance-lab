// No console window in release builds
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod parsing;
mod serial;

use serial::SerialManager;
use tauri::{Manager, State};

#[tauri::command]
fn serial_status(serial: State<'_, SerialManager>) -> bool {
    serial.is_connected()
}

#[tauri::command]
fn tare(serial: State<'_, SerialManager>) {
    serial.send("gz");
}

#[tauri::command]
fn connect(serial: State<'_, SerialManager>) {
    serial.connect_now();
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let manager = SerialManager::start(app.handle().clone());
            app.manage(manager);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![serial_status, tare, connect])
        .run(tauri::generate_context!())
        .expect("error while running Balance Lab");
}
