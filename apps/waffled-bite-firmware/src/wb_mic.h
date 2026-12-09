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
  // board -> laptop: a recording
  WB_MIC_FRAME_INFO = 1, // payload: wb_mic_info_payload
  WB_MIC_FRAME_PCM = 2,  // payload: one chunk of 16-bit mono PCM, seq = chunk index
  WB_MIC_FRAME_END = 3,  // empty payload
  // laptop -> board: Janet's turn
  WB_FRAME_TEXT = 4,      // seq = WbTextRole, payload = UTF-8 text
  WB_FRAME_PLAY_INFO = 5, // payload: wb_mic_info_payload for the reply audio
  WB_FRAME_PLAY_PCM = 6,  // payload: one chunk of reply PCM, seq = chunk index
  // board -> laptop, idle + streaming on ("L1"): one mic block, seq counts up,
  // never resent (the wake word tolerates a gap)
  WB_FRAME_LIVE = 7,
};

enum WbTextRole : uint16_t
{
  WB_TEXT_YOU = 0,    // what Whisper heard
  WB_TEXT_JANET = 1,  // Janet's reply
  WB_TEXT_STATUS = 2, // "Thinking...", errors
};

constexpr size_t WB_MIC_FRAME_OVERHEAD = 13;
constexpr uint16_t WB_MIC_CHUNK_BYTES = 1024;
constexpr size_t WB_MIC_INFO_BYTES = 12;
constexpr uint16_t WB_FRAME_MAX_PAYLOAD = 2048;

uint32_t wb_mic_crc32(const uint8_t *data, size_t len);

// Writes the whole frame to `out` (needs len + WB_MIC_FRAME_OVERHEAD bytes) and
// returns its size.
size_t wb_mic_frame_encode(uint8_t type, uint16_t seq, const uint8_t *payload, uint16_t len, uint8_t *out);

uint16_t wb_mic_chunk_count(uint32_t totalBytes, uint16_t chunkBytes);

// sample rate u32 | total PCM bytes u32 | chunk bytes u16 | chunk count u16
size_t wb_mic_info_payload(uint32_t sampleRateHz, uint32_t totalBytes, uint16_t chunkBytes,
                           uint8_t out[WB_MIC_INFO_BYTES]);

// Splits what the laptop sends into frames and plain text command lines ("P",
// "R5", "S12"), fed one byte at a time. A frame with a bad CRC is dropped and
// counted; the caller asks for that chunk again.
class WbFrameParser
{
public:
  enum Event { None, Frame, Line };

  Event feed(uint8_t b);

  uint8_t type() const { return m_buf[4]; }
  uint16_t seq() const { return (uint16_t)(m_buf[5] | m_buf[6] << 8); }
  uint16_t len() const { return (uint16_t)(m_buf[7] | m_buf[8] << 8); }
  const uint8_t *payload() const { return m_buf + 9; }
  const char *line() const { return m_line; }
  uint32_t crcErrors() const { return m_crcErrors; }

private:
  void toText();

  uint8_t m_buf[WB_FRAME_MAX_PAYLOAD + WB_MIC_FRAME_OVERHEAD];
  size_t m_have = 0;
  bool m_inFrame = false;
  int m_magic = 0;
  char m_line[64];
  size_t m_lineLen = 0;
  uint32_t m_crcErrors = 0;
};

// Reads wb_mic_info_payload back. False if `len` is wrong.
bool wb_mic_info_parse(const uint8_t *p, size_t len, uint32_t *sampleRateHz, uint32_t *totalBytes,
                       uint16_t *chunkBytes, uint16_t *chunkCount);

constexpr float WB_MIC_DBFS_FLOOR = -96.0f;

// RMS level where 0 dBFS is a full-scale square wave (every sample at +/-32767),
// clamped to WB_MIC_DBFS_FLOOR so silence draws as an empty meter.
float wb_mic_dbfs(const int16_t *samples, size_t n);

// Absolute peak; -32768 reports as 32767 so the result always fits.
int16_t wb_mic_peak(const int16_t *samples, size_t n);
