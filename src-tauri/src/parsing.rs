//! Port of `src/main/parsing.ts`: one CSV line from the LSM6DS3 firmware
//! (milli-units) to a telemetry frame.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TelemetryFrame {
    pub ax: f64,
    pub ay: f64,
    pub az: f64,
    pub gx: f64,
    pub gy: f64,
    pub gz: f64,
    pub roll: f64,
    pub pitch: f64,
    pub yaw: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature_c: Option<f64>,
}

/// Like JavaScript's `Number(s)` for the inputs the firmware sends:
/// surrounding whitespace is ignored and an empty field is 0.
fn js_number(s: &str) -> Option<f64> {
    let t = s.trim();
    if t.is_empty() {
        return Some(0.0);
    }
    t.parse::<f64>().ok().filter(|v| !v.is_nan())
}

pub fn parse_line(line: &str) -> Option<TelemetryFrame> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }

    let parts: Vec<&str> = trimmed.split(',').collect();
    let n = parts.len();
    if n != 6 && n != 8 && n != 9 {
        return None;
    }

    let mut nums = [0.0f64; 9];
    for (slot, part) in nums.iter_mut().zip(&parts) {
        *slot = js_number(part)? / 1000.0;
    }

    let (roll, pitch) = if n >= 8 { (nums[6], nums[7]) } else { (0.0, 0.0) };
    let temperature_c = if n == 9 { Some(nums[8]) } else { None };

    Some(TelemetryFrame {
        ax: nums[0],
        ay: nums[1],
        az: nums[2],
        gx: nums[3],
        gy: nums[4],
        gz: nums[5],
        roll,
        pitch,
        yaw: 0.0,
        temperature_c,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn field_counts() {
        assert!(parse_line("1000,2000,3000,4000,5000,6000").is_some());
        assert!(parse_line("1000,2000,3000,4000,5000,6000,7000,8000").is_some());
        assert!(parse_line("1000,2000,3000,4000,5000,6000,7000,8000,25000").is_some());
        assert!(parse_line("1,2,3,4,5").is_none());
        assert!(parse_line("1,2,3,4,5,6,7").is_none());
        assert!(parse_line("1,2,3,4,5,6,7,8,9,10").is_none());
        assert!(parse_line("").is_none());
        assert!(parse_line("start ok").is_none());
        assert!(parse_line("1,2,3,a,5,6").is_none());
    }

    #[test]
    fn scaling() {
        let f = parse_line("1000,2000,3000,500,750,1000,15000,8500,25300\r\n").unwrap();
        assert_eq!((f.ax, f.ay, f.az), (1.0, 2.0, 3.0));
        assert_eq!((f.gx, f.gy, f.gz), (0.5, 0.75, 1.0));
        assert_eq!((f.roll, f.pitch), (15.0, 8.5));
        assert_eq!(f.temperature_c, Some(25.3));
        let f = parse_line("0,0,0,0,0,0").unwrap();
        assert_eq!((f.roll, f.pitch, f.temperature_c), (0.0, 0.0, None));
    }
}
