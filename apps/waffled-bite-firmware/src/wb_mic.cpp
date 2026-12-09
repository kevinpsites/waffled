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
