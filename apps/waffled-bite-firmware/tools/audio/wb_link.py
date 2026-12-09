"""The laptop end of the voice-lab serial link (wire format: src/wb_mic.h).

Frames, little-endian: "WBMC" | type u8 | seq u16 | len u16 | payload | crc32 u32,
CRC (zlib's) over type..payload. Anything outside a frame is text: the board's
"WB: ..." status lines one way, single-letter commands ("P", "R5", "S12") the other.
"""

import glob
import struct
import sys
import time
import zlib

FRAME_INFO, FRAME_PCM, FRAME_END = 1, 2, 3
FRAME_TEXT, FRAME_PLAY_INFO, FRAME_PLAY_PCM = 4, 5, 6
FRAME_LIVE = 7
TEXT_YOU, TEXT_JANET, TEXT_STATUS = 0, 1, 2
MAGIC = b"WBMC"
HEADER = 9  # magic + type + seq + len
MAX_PAYLOAD = 4096
BOARD_MAX_PAYLOAD = 2048  # WB_FRAME_MAX_PAYLOAD
CHUNK = 1024
RATE = 16000


def encode_frame(ftype, seq, payload=b""):
    body = struct.pack("<BHH", ftype, seq, len(payload)) + payload
    return MAGIC + body + struct.pack("<I", zlib.crc32(body))


def info_payload(total, rate=RATE, chunk=CHUNK):
    return struct.pack("<IIHH", rate, total, chunk, (total + chunk - 1) // chunk)


def reply_frames(you, janet, pcm, chunk=CHUNK):
    """Everything the board needs for Janet's turn, in send order."""
    frames = [
        encode_frame(FRAME_TEXT, TEXT_YOU, you.encode()[:BOARD_MAX_PAYLOAD]),
        encode_frame(FRAME_TEXT, TEXT_JANET, janet.encode()[:BOARD_MAX_PAYLOAD]),
        encode_frame(FRAME_PLAY_INFO, 0, info_payload(len(pcm), chunk=chunk)),
    ]
    for seq, off in enumerate(range(0, len(pcm), chunk)):
        frames.append(encode_frame(FRAME_PLAY_PCM, seq, pcm[off:off + chunk]))
    return frames


class FrameDecoder:
    """Turns a byte stream into (type, seq, payload) frames; keeps "WB:" lines aside."""

    def __init__(self):
        self.buf = bytearray()
        self.text = bytearray()
        self.lines = []
        self.crc_errors = 0

    def _text(self, data):
        self.text += data
        *done, self.text = self.text.split(b"\n")
        self.text = bytearray(self.text)
        for line in done:
            line = line.strip().decode(errors="replace")
            start = line.find("WB:")
            if start >= 0:
                self.lines.append(line[start:])

    def take_lines(self):
        out, self.lines = self.lines, []
        return out

    def feed(self, data):
        self.buf += data
        frames = []
        while True:
            start = self.buf.find(MAGIC)
            if start < 0:
                # Hold back only a tail that could still become the magic.
                keep = next((k for k in range(len(MAGIC) - 1, 0, -1) if self.buf.endswith(MAGIC[:k])), 0)
                cut = len(self.buf) - keep
                self._text(bytes(self.buf[:cut]))
                del self.buf[:cut]
                return frames
            self._text(bytes(self.buf[:start]))
            del self.buf[:start]
            if len(self.buf) < HEADER:
                return frames
            ftype, seq, length = struct.unpack_from("<BHH", self.buf, 4)
            if length > MAX_PAYLOAD:
                del self.buf[:1]
                continue
            total = HEADER + length + 4
            if len(self.buf) < total:
                return frames
            body = bytes(self.buf[4: HEADER + length])
            (crc,) = struct.unpack_from("<I", self.buf, HEADER + length)
            if zlib.crc32(body) == crc:
                frames.append((ftype, seq, body[5:]))
                del self.buf[:total]
            else:
                self.crc_errors += 1
                del self.buf[:1]


class Recording:
    def __init__(self):
        self.sample_rate = None
        self.total = self.count = self.chunk = 0
        self.chunks = {}
        self.ended = False

    def add(self, ftype, seq, payload):
        if ftype == FRAME_INFO:
            self.sample_rate, self.total, self.chunk, self.count = struct.unpack("<IIHH", payload)
            self.chunks = {}
            self.ended = False
        elif ftype == FRAME_PCM:
            self.chunks[seq] = payload
        elif ftype == FRAME_END:
            self.ended = True

    def missing(self):
        return [i for i in range(self.count) if i not in self.chunks]

    def pcm(self, fill=False):
        """The recording; with fill, chunks that never arrived become silence."""
        gap = bytes(self.chunk) if fill else None
        return b"".join(self.chunks.get(i, gap) for i in range(self.count))[: self.total]


def find_port():
    ports = sorted(glob.glob("/dev/cu.wchusbserial*"))
    if not ports:
        sys.exit("No /dev/cu.wchusbserial* port — is the board plugged into its UART USB-C port?")
    return ports[0]


def open_port(port=None, baud=921600):
    import serial  # pyserial

    s = serial.Serial()
    s.port, s.baudrate, s.timeout = port or find_port(), baud, 0.05
    s.dtr = s.rts = False  # asserting either on open resets the board
    s.open()
    s.reset_input_buffer()
    return s


def wait_until_ready(port, timeout=15.0):
    """Ping until the board answers. Opening the port can reboot it, so a command
    sent straight away is lost while it boots."""
    seen = bytearray()
    deadline = time.time() + timeout
    while time.time() < deadline:
        port.write(b"P\n")
        end = time.time() + 0.5
        while time.time() < end:
            seen += port.read(256)
        for line in seen.split(b"\n"):
            if line.startswith(b"WB: ready"):
                return line.decode(errors="replace").strip()
    sys.exit("The board never answered — is the voice-lab firmware flashed and the port right?")
