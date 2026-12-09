#include "wb_voice.h"

#include <math.h>
#include <string.h>

void WbPtt::idleLevel(float dbfs)
{
  if (!m_haveFloor)
  {
    m_floor = dbfs;
    m_haveFloor = true;
    return;
  }
  // Falls fast, rises slowly: someone talking before the tap must not convince
  // the meter that the room itself is loud.
  m_floor += (dbfs < m_floor ? 0.3f : 0.01f) * (dbfs - m_floor);
}

void WbPtt::start(uint32_t nowMs)
{
  m_state = WbPttState::Listening;
  m_heard = false;
  m_startMs = m_lastSpeechMs = nowMs;
}

void WbPtt::tap(uint32_t)
{
  if (m_state == WbPttState::Listening) m_state = m_heard ? WbPttState::Done : WbPttState::Cancelled;
}

WbPttState WbPtt::onBlock(float dbfs, uint32_t nowMs)
{
  if (m_state != WbPttState::Listening) return m_state;
  if (dbfs > m_floor + m_cfg.speechMarginDb)
  {
    m_heard = true;
    m_lastSpeechMs = nowMs;
  }
  uint32_t elapsed = nowMs - m_startMs;
  if (elapsed >= m_cfg.maxMs)
    m_state = m_heard ? WbPttState::Done : WbPttState::Cancelled;
  else if (m_heard && nowMs - m_lastSpeechMs >= m_cfg.silenceEndMs)
    m_state = WbPttState::Done;
  else if (!m_heard && elapsed >= m_cfg.noSpeechMs)
    m_state = WbPttState::Cancelled;
  return m_state;
}

size_t wb_listen_chime(int16_t *out, size_t maxSamples, uint32_t rateHz)
{
  const float notes[2] = {880.0f, 1320.0f};
  size_t total = (size_t)rateHz * WB_CHIME_MS / 1000, per = total / 2;
  size_t n = total < maxSamples ? total : maxSamples;
  size_t attack = rateHz / 200, release = rateHz / 200; // 5 ms each: no clicks
  for (size_t i = 0; i < n; i++)
  {
    size_t k = i < per ? 0 : 1, t = i - k * per, len = k ? total - per : per;
    float env = expf(-3.0f * (float)t / (float)len); // a struck, decaying note
    if (t < attack) env *= (float)t / (float)attack;
    if (len - t <= release) env *= (float)(len - t - 1) / (float)release;
    out[i] = (int16_t)(20000.0f * env * sinf(2.0f * (float)M_PI * notes[k] * (float)t / (float)rateHz));
  }
  return n;
}

void WbPreroll::begin(uint8_t *mem, size_t capBytes)
{
  m_mem = mem;
  m_cap = mem ? capBytes : 0;
  clear();
}

void WbPreroll::push(const uint8_t *data, size_t len)
{
  if (m_cap == 0) return;
  if (len > m_cap)
  {
    data += len - m_cap;
    len = m_cap;
  }
  size_t first = m_cap - m_head < len ? m_cap - m_head : len;
  memcpy(m_mem + m_head, data, first);
  memcpy(m_mem, data + first, len - first);
  m_head = (m_head + len) % m_cap;
  m_fill = m_fill + len > m_cap ? m_cap : m_fill + len;
}

size_t WbPreroll::copyOut(uint8_t *out) const
{
  size_t start = (m_head + m_cap - m_fill) % (m_cap ? m_cap : 1);
  size_t first = m_cap - start < m_fill ? m_cap - start : m_fill;
  if (m_fill == 0) return 0;
  memcpy(out, m_mem + start, first);
  memcpy(out + first, m_mem, m_fill - first);
  return m_fill;
}

bool WbPlayBuffer::begin(uint8_t *mem, size_t cap, uint32_t totalBytes, uint16_t chunkBytes)
{
  m_total = 0;
  if (!mem || chunkBytes == 0 || totalBytes == 0 || totalBytes > cap) return false;
  uint32_t count = (totalBytes + chunkBytes - 1) / chunkBytes;
  if (count > MAX_CHUNKS) return false;
  m_mem = mem;
  m_total = totalBytes;
  m_chunk = chunkBytes;
  m_count = (uint16_t)count;
  memset(m_have, 0, sizeof(m_have));
  m_contig = m_playPos = 0;
  return true;
}

bool WbPlayBuffer::put(uint16_t seq, const uint8_t *data, uint16_t len)
{
  if (m_total == 0 || seq >= m_count) return false;
  size_t off = (size_t)seq * m_chunk;
  size_t expect = seq == m_count - 1 ? m_total - off : m_chunk;
  if (len != expect) return false;
  if (!has(seq))
  {
    memcpy(m_mem + off, data, len);
    m_have[seq >> 5] |= 1u << (seq & 31);
  }
  while (m_contig < m_total && has((uint16_t)(m_contig / m_chunk)))
  {
    size_t next = m_contig + m_chunk;
    m_contig = next > m_total ? m_total : next;
  }
  return true;
}

bool WbPlayBuffer::readyToStart(size_t prerollBytes) const
{
  return m_total > 0 && (complete() || m_contig >= prerollBytes);
}

size_t WbPlayBuffer::read(int16_t *out, size_t maxSamples)
{
  if (m_total == 0) return 0;
  size_t avail = (m_contig - m_playPos) / 2;
  size_t n = avail < maxSamples ? avail : maxSamples;
  memcpy(out, m_mem + m_playPos, n * 2);
  m_playPos += n * 2;
  // An odd trailing byte can never form a sample; treat it as played.
  if (complete() && m_total - m_playPos < 2) m_playPos = m_total;
  return n;
}

int WbPlayBuffer::missing(uint16_t beforeSeq, uint16_t *out, int max) const
{
  int n = 0;
  uint16_t end = beforeSeq < m_count ? beforeSeq : m_count;
  for (uint16_t s = 0; s < end && n < max; s++)
    if (!has(s)) out[n++] = s;
  return n;
}
