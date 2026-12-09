#include "wb_mic.h"

#include <math.h>
#include <string.h>

static void put_u16(uint8_t *p, uint16_t v)
{
  p[0] = (uint8_t)v;
  p[1] = (uint8_t)(v >> 8);
}

static void put_u32(uint8_t *p, uint32_t v)
{
  put_u16(p, (uint16_t)v);
  put_u16(p + 2, (uint16_t)(v >> 16));
}

uint32_t wb_mic_crc32(const uint8_t *data, size_t len)
{
  uint32_t crc = 0xFFFFFFFFu;
  for (size_t i = 0; i < len; i++)
  {
    crc ^= data[i];
    for (int b = 0; b < 8; b++) crc = (crc >> 1) ^ (0xEDB88320u & (0u - (crc & 1u)));
  }
  return ~crc;
}

size_t wb_mic_frame_encode(uint8_t type, uint16_t seq, const uint8_t *payload, uint16_t len, uint8_t *out)
{
  memcpy(out, "WBMC", 4);
  out[4] = type;
  put_u16(out + 5, seq);
  put_u16(out + 7, len);
  if (len) memcpy(out + 9, payload, len);
  put_u32(out + 9 + len, wb_mic_crc32(out + 4, 5 + (size_t)len));
  return WB_MIC_FRAME_OVERHEAD + len;
}

uint16_t wb_mic_chunk_count(uint32_t totalBytes, uint16_t chunkBytes)
{
  return (uint16_t)((totalBytes + chunkBytes - 1) / chunkBytes);
}

size_t wb_mic_info_payload(uint32_t sampleRateHz, uint32_t totalBytes, uint16_t chunkBytes,
                           uint8_t out[WB_MIC_INFO_BYTES])
{
  put_u32(out, sampleRateHz);
  put_u32(out + 4, totalBytes);
  put_u16(out + 8, chunkBytes);
  put_u16(out + 10, wb_mic_chunk_count(totalBytes, chunkBytes));
  return WB_MIC_INFO_BYTES;
}

bool wb_mic_info_parse(const uint8_t *p, size_t len, uint32_t *sampleRateHz, uint32_t *totalBytes,
                       uint16_t *chunkBytes, uint16_t *chunkCount)
{
  if (len != WB_MIC_INFO_BYTES) return false;
  *sampleRateHz = (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
  *totalBytes = (uint32_t)p[4] | (uint32_t)p[5] << 8 | (uint32_t)p[6] << 16 | (uint32_t)p[7] << 24;
  *chunkBytes = (uint16_t)(p[8] | p[9] << 8);
  *chunkCount = (uint16_t)(p[10] | p[11] << 8);
  return true;
}

void WbFrameParser::toText()
{
  m_inFrame = false;
  m_have = 0;
  m_magic = 0;
}

WbFrameParser::Event WbFrameParser::feed(uint8_t b)
{
  static const char MAGIC[] = "WBMC";
  if (m_inFrame)
  {
    m_buf[m_have++] = b;
    if (m_have == 9 && len() > WB_FRAME_MAX_PAYLOAD)
    {
      toText();
      return None;
    }
    if (m_have < 9 || m_have < (size_t)len() + WB_MIC_FRAME_OVERHEAD) return None;
    size_t body = 5 + (size_t)len();
    const uint8_t *c = m_buf + 4 + body;
    uint32_t crc = (uint32_t)c[0] | (uint32_t)c[1] << 8 | (uint32_t)c[2] << 16 | (uint32_t)c[3] << 24;
    bool ok = crc == wb_mic_crc32(m_buf + 4, body);
    toText();
    if (ok) return Frame;
    m_crcErrors++;
    return None;
  }

  if (b == (uint8_t)MAGIC[m_magic])
  {
    if (++m_magic == 4)
    {
      memcpy(m_buf, MAGIC, 4);
      m_have = 4;
      m_inFrame = true;
      m_magic = 0;
      m_lineLen = 0;
    }
    return None;
  }
  // A partial magic that didn't complete was ordinary text after all.
  for (int i = 0; i < m_magic && m_lineLen < sizeof(m_line) - 1; i++) m_line[m_lineLen++] = MAGIC[i];
  m_magic = b == (uint8_t)MAGIC[0] ? 1 : 0;
  if (m_magic) return None;

  if (b == '\n')
  {
    m_line[m_lineLen] = 0;
    bool any = m_lineLen > 0;
    m_lineLen = 0;
    return any ? Line : None;
  }
  if (b != '\r' && m_lineLen < sizeof(m_line) - 1) m_line[m_lineLen++] = (char)b;
  return None;
}

float wb_mic_dbfs(const int16_t *samples, size_t n)
{
  if (n == 0) return WB_MIC_DBFS_FLOOR;
  double sum = 0;
  for (size_t i = 0; i < n; i++) sum += (double)samples[i] * samples[i];
  double rms = sqrt(sum / (double)n) / 32767.0;
  if (rms <= 0) return WB_MIC_DBFS_FLOOR;
  float db = (float)(20.0 * log10(rms));
  return db < WB_MIC_DBFS_FLOOR ? WB_MIC_DBFS_FLOOR : db;
}

int16_t wb_mic_peak(const int16_t *samples, size_t n)
{
  int32_t peak = 0;
  for (size_t i = 0; i < n; i++)
  {
    int32_t a = samples[i] < 0 ? -(int32_t)samples[i] : samples[i];
    if (a > peak) peak = a;
  }
  return (int16_t)(peak > 32767 ? 32767 : peak);
}
