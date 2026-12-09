// Pure logic behind the voice lab's push-to-talk turn (test/test_voice):
//   WbPtt         — when a tap-started utterance is over (endpointing)
//   WbPlayBuffer  — Janet's reply audio arriving in chunks, possibly out of
//                   order after resends, played back from the front
#pragma once

#include <stddef.h>
#include <stdint.h>

struct WbPttConfig
{
  float speechMarginDb = 10.0f;   // louder than the room by this much counts as speech
  uint32_t silenceEndMs = 900;    // this much quiet after speech ends the utterance
  uint32_t noSpeechMs = 5000;     // nothing said this long after the tap: give up
  uint32_t maxMs = 15000;         // hard cap on one utterance
};

enum class WbPttState
{
  Idle,
  Listening,
  Done,      // send what was recorded
  Cancelled, // nothing worth sending
};

class WbPtt
{
public:
  explicit WbPtt(WbPttConfig cfg = WbPttConfig()) : m_cfg(cfg) {}

  // Track the room's level between turns; drives the speech threshold.
  void idleLevel(float dbfs);
  float noiseFloorDb() const { return m_floor; }

  void start(uint32_t nowMs);
  // A second tap ends the utterance early.
  void tap(uint32_t nowMs);
  WbPttState onBlock(float dbfs, uint32_t nowMs);
  WbPttState state() const { return m_state; }
  bool heardSpeech() const { return m_heard; }
  void reset() { m_state = WbPttState::Idle; }

private:
  WbPttConfig m_cfg;
  WbPttState m_state = WbPttState::Idle;
  float m_floor = -60.0f;
  bool m_haveFloor = false;
  bool m_heard = false;
  uint32_t m_startMs = 0, m_lastSpeechMs = 0;
};

// "I'm listening": two rising notes (880 then 1320 Hz, both well above the
// speaker's ~300 Hz floor). Writes up to maxSamples, returns how many.
constexpr uint32_t WB_CHIME_MS = 220;
size_t wb_listen_chime(int16_t *out, size_t maxSamples, uint32_t rateHz);

// The last moments of mic audio before a wake word fired, so a command said in
// the same breath ("hey Janet, what's for dinner") isn't clipped by the time
// detection takes.
class WbPreroll
{
public:
  void begin(uint8_t *mem, size_t capBytes);
  void push(const uint8_t *data, size_t len);
  // Oldest-first copy of what's held; returns the bytes written (<= capBytes).
  size_t copyOut(uint8_t *out) const;
  void clear() { m_fill = m_head = 0; }

private:
  uint8_t *m_mem = nullptr;
  size_t m_cap = 0, m_head = 0, m_fill = 0;
};

class WbPlayBuffer
{
public:
  static constexpr uint16_t MAX_CHUNKS = 2048;

  // `mem` must hold totalBytes. False (and nothing to play) if it doesn't fit.
  bool begin(uint8_t *mem, size_t cap, uint32_t totalBytes, uint16_t chunkBytes);
  bool put(uint16_t seq, const uint8_t *data, uint16_t len);

  bool active() const { return m_total > 0; }
  size_t contiguousBytes() const { return m_contig; }
  bool complete() const { return m_contig >= m_total; }
  // Enough has arrived in order to start playing without running dry.
  bool readyToStart(size_t prerollBytes) const;
  // Copies up to maxSamples from the play position; fewer (or 0) while the next
  // chunk hasn't arrived yet.
  size_t read(int16_t *out, size_t maxSamples);
  bool finished() const { return m_total > 0 && m_playPos >= m_total; }
  // Up to `max` missing chunks below `beforeSeq`, lowest first.
  int missing(uint16_t beforeSeq, uint16_t *out, int max) const;
  uint16_t chunkCount() const { return m_count; }
  void clear() { m_total = 0; }

private:
  bool has(uint16_t seq) const { return m_have[seq >> 5] & (1u << (seq & 31)); }

  uint8_t *m_mem = nullptr;
  uint32_t m_total = 0;
  uint16_t m_chunk = 0, m_count = 0;
  uint32_t m_have[MAX_CHUNKS / 32];
  size_t m_contig = 0, m_playPos = 0;
};
