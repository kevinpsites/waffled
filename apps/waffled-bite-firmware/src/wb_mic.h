// Voice-lab mic helpers: the serial wire format that carries a recording to a
// laptop, and level metering for the on-screen meter. Pure (no I/O) so
// test/test_mic covers them on the desktop; tools/audio/mic_capture.py is the
// receiving end and its test decodes the same golden frame.
#pragma once

#include <stddef.h>
#include <stdint.h>

// Frame, little-endian: "WBMC" | type u8 | seq u16 | len u16 | payload | crc32 u32.
// The CRC (standard CRC-32, zlib's) covers type through payload. The magic lets
// the receiver resync past console log lines that share the UART.
enum WbMicFrameType : uint8_t
{
  WB_MIC_FRAME_INFO = 1, // payload: wb_mic_info_payload
  WB_MIC_FRAME_PCM = 2,  // payload: one chunk of 16-bit mono PCM, seq = chunk index
  WB_MIC_FRAME_END = 3,  // empty payload
};

constexpr size_t WB_MIC_FRAME_OVERHEAD = 13;
constexpr uint16_t WB_MIC_CHUNK_BYTES = 1024;
constexpr size_t WB_MIC_INFO_BYTES = 12;

uint32_t wb_mic_crc32(const uint8_t *data, size_t len);

// Writes the whole frame to `out` (needs len + WB_MIC_FRAME_OVERHEAD bytes) and
// returns its size.
size_t wb_mic_frame_encode(uint8_t type, uint16_t seq, const uint8_t *payload, uint16_t len, uint8_t *out);

uint16_t wb_mic_chunk_count(uint32_t totalBytes, uint16_t chunkBytes);

// sample rate u32 | total PCM bytes u32 | chunk bytes u16 | chunk count u16
size_t wb_mic_info_payload(uint32_t sampleRateHz, uint32_t totalBytes, uint16_t chunkBytes,
                           uint8_t out[WB_MIC_INFO_BYTES]);

constexpr float WB_MIC_DBFS_FLOOR = -96.0f;

// RMS level where 0 dBFS is a full-scale square wave (every sample at +/-32767),
// clamped to WB_MIC_DBFS_FLOOR so silence draws as an empty meter.
float wb_mic_dbfs(const int16_t *samples, size_t n);

// Absolute peak; -32768 reports as 32767 so the result always fits.
int16_t wb_mic_peak(const int16_t *samples, size_t n);
