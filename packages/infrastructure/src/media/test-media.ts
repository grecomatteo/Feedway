import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import sharp from 'sharp'

// Test files for the media tools (plan 04, Test): small, made here with ffmpeg and sharp, so the
// tests run with the ffmpeg of the machine (the image's in CI).

export type VideoFixture =
  /** H.264 and AAC, 2 s, 320×240, moov at the end (ffmpeg's default) */
  | 'h264-moov-end.mp4'
  /** HEVC tagged hvc1, as iPhones film it, no sound, 1 s */
  | 'hevc.mov'
  /** 1000 s at one frame per second, 16×16: over the 900 s of a reel */
  | 'long.mp4'
  /** H.264 and AAC, 4 s, 540×960, 30 fps: a reel for Instagram and Facebook */
  | 'reel.mp4'
  /** one frame of 4200×4200: over the 4096×4096 limit */
  | 'huge.mp4'
  /** 2160×3840, as an iPhone films in 4K, 1 s, with sound: over the 1920 of Reels (D-40) */
  | '4k-portrait.mp4'
  /** HEVC in 10 bit HLG, as iPhones film in HDR, 1080×2000: over the 1920 of Reels */
  | 'hdr-hlg.mov'
  /** small H.264 with sound at 96 kHz and 6 channels: Reels take 48 kHz in stereo at most */
  | 'audio-96k.mp4'
  /** 60 frames a second, then 20: a frame rate that is not fixed */
  | 'vfr.mp4'
  /** 120 frames a second, as a slow motion: over the 60 of Reels */
  | 'fps-120.mp4'
  /** 16:9, 640×360 at 25 fps, 3 s, with sound: a reel that is not 9:16 (plan 07 Task 6) */
  | 'wide.mp4'
  /** 9:16, 90×160 at 25 fps, 65 s, with sound: a story over its 60 seconds */
  | 'story-65s.mp4'

const SOURCES: Record<VideoFixture, string[]> = {
  'wide.mp4': [
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=640x360:rate=25',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440',
    '-t',
    '3',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
  ],
  'story-65s.mp4': [
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=90x160:rate=25',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440',
    '-t',
    '65',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
  ],
  'h264-moov-end.mp4': [
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=320x240:rate=30',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440',
    '-t',
    '2',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
    // a place, as phones write it: the copies must not keep it
    '-metadata',
    'location=+45.4642+009.1900/',
  ],
  'hevc.mov': [
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=320x240:rate=30',
    '-t',
    '1',
    '-c:v',
    'libx265',
    '-x265-params',
    'log-level=error',
    '-tag:v',
    'hvc1',
    '-pix_fmt',
    'yuv420p',
  ],
  'long.mp4': [
    '-f',
    'lavfi',
    '-i',
    'color=size=16x16:rate=1',
    '-t',
    '1000',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
  ],
  'huge.mp4': [
    '-f',
    'lavfi',
    '-i',
    'color=size=4200x4200:rate=1',
    '-t',
    '1',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
  ],
  '4k-portrait.mp4': [
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=2160x3840:rate=30',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=48000',
    '-t',
    '1',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
  ],
  'reel.mp4': [
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=540x960:rate=30',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=48000',
    '-t',
    '4',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-shortest',
  ],
  'hdr-hlg.mov': [
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=1080x2000:rate=30',
    '-t',
    '0.5',
    '-c:v',
    'libx265',
    '-preset',
    'ultrafast',
    '-x265-params',
    'log-level=error',
    '-pix_fmt',
    'yuv420p10le',
    '-color_primaries',
    'bt2020',
    '-color_trc',
    'arib-std-b67',
    '-colorspace',
    'bt2020nc',
    '-tag:v',
    'hvc1',
  ],
  'audio-96k.mp4': [
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=320x240:rate=30',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=96000',
    '-t',
    '1',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-ac',
    '6',
    '-shortest',
  ],
  'fps-120.mp4': [
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=320x240:rate=120',
    '-t',
    '0.5',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
  ],
  'vfr.mp4': [
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=320x240:rate=60',
    '-t',
    '2',
    '-vf',
    "setpts='if(lt(N,60),N/60,1+(N-60)/20)/TB'",
    '-fps_mode',
    'vfr',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
  ],
}

/** Writes the video into `dir` and returns its path. */
export function makeVideo(dir: string, name: VideoFixture): string {
  const path = join(dir, name)
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...SOURCES[name], path], {
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  return path
}

/** ffprobe's view of a file, for the assertions. */
export function probeFile(path: string): {
  streams: { codec_type: string; codec_name: string; width?: number; height?: number }[]
  format: { format_name: string; duration?: string; tags?: Record<string, string> }
} {
  const out = execFileSync(
    'ffprobe',
    ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path],
    { encoding: 'utf8' },
  )
  return JSON.parse(out) as ReturnType<typeof probeFile>
}

/** A playlist dressed as `.mp4`: it names a local file and an address. */
export function hlsPlaylist(url: string): Buffer {
  return Buffer.from(
    [
      '#EXTM3U',
      '#EXT-X-TARGETDURATION:1',
      '#EXTINF:1,',
      `${url}/segment.ts`,
      '#EXTINF:1,',
      'file:///etc/passwd',
      '#EXT-X-ENDLIST',
      '',
    ].join('\n'),
  )
}

/** The same playlist behind an MP4 `ftyp` box: the type check passes, the demuxer must not. */
export function hlsBehindFtyp(url: string): Buffer {
  const ftyp = Buffer.alloc(20)
  ftyp.writeUInt32BE(20, 0)
  ftyp.write('ftypisom', 4, 'latin1')
  ftyp.writeUInt32BE(512, 12)
  ftyp.write('isom', 16, 'latin1')
  return Buffer.concat([ftyp, hlsPlaylist(url)])
}

function chunk(type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, crc])
}

/**
 * A PNG of a few hundred bytes whose header says `width`×`height` (a decompression bomb): only
 * the first row of pixels is there.
 */
export function pngBomb(width: number, height: number): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr.writeUInt8(8, 8) // bit depth
  ihdr.writeUInt8(0, 9) // greyscale
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(Buffer.alloc(Math.min(width + 1, 1 << 16)))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

/** A PNG in Display P3 of one colour, red-orange, that sRGB shows differently. */
export function displayP3Png(): Promise<Buffer> {
  return sharp({
    create: { width: 64, height: 48, channels: 3, background: { r: 200, g: 80, b: 60 } },
  })
    .withIccProfile('p3')
    .png()
    .toBuffer()
}

/** The first pixel of an image and whether it carries a colour profile. */
export async function firstPixel(bytes: Buffer): Promise<{ rgb: number[]; icc: boolean }> {
  const meta = await sharp(bytes).metadata()
  const data = await sharp(bytes).raw().toBuffer()
  return { rgb: [...data.subarray(0, 3)], icc: meta.icc !== undefined }
}

/**
 * A 4 s H.264 MP4 with a few bytes damaged halfway: the decoder complains of some blocks and
 * hides them, every frame is still there (a phone video with a glitch).
 */
export function makeDamagedVideo(dir: string): string {
  const path = join(dir, 'damaged.mp4')
  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x240:rate=10',
      '-t',
      '4',
      '-c:v',
      'libx264',
      '-g',
      '10',
      '-pix_fmt',
      'yuv420p',
      path,
    ],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  )
  const bytes = readFileSync(path)
  const at = Math.floor(bytes.length / 2)
  for (let i = at; i < at + 200; i++) bytes[i] = (bytes[i] ?? 0) ^ 0x5a
  writeFileSync(path, bytes)
  return path
}

/**
 * An H.264 MP4 whose stream switches from `small` to `large` frames halfway: the header (the
 * first SPS) says only `small`. `then`: small frames again after the large ones; `audio`: a
 * silent track as long as the whole video, so the container lasts the full time.
 */
export function makeResolutionSwitch(
  dir: string,
  small: string,
  large: string,
  opts: { then?: string; audio?: boolean; smallSeconds?: number; largeFrames?: number } = {},
): string {
  const part = (size: string, name: string, length: string[] = ['-t', '1']) => {
    const path = join(dir, name)
    execFileSync(
      'ffmpeg',
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        `testsrc=size=${size}:rate=10`,
        ...length,
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-bsf:v',
        'h264_mp4toannexb',
        '-f',
        'h264',
        path,
      ],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    )
    return path
  }
  const smallLength = ['-t', String(opts.smallSeconds ?? 1)]
  const largeLength = opts.largeFrames ? ['-frames:v', String(opts.largeFrames)] : ['-t', '1']
  const parts = [part(small, 'a.h264', smallLength), part(large, 'b.h264', largeLength)]
  if (opts.then) parts.push(part(opts.then, 'c.h264', smallLength))
  const joined = join(dir, 'switch.h264')
  writeFileSync(joined, Buffer.concat(parts.map((p) => readFileSync(p))))
  const out = join(dir, opts.audio || opts.then ? 'switch-variant.mp4' : 'switch.mp4')
  const seconds = String(parts.length * (opts.smallSeconds ?? 1))
  const audio = opts.audio
    ? ['-f', 'lavfi', '-t', seconds, '-i', 'anullsrc=r=48000:cl=mono', '-c:a', 'aac']
    : []
  execFileSync(
    'ffmpeg',
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-r',
      '10',
      '-i',
      joined,
      ...audio.slice(0, 6),
      '-map',
      '0:v',
      ...(opts.audio ? ['-map', '1:a', ...audio.slice(6)] : []),
      '-c:v',
      'copy',
      out,
    ],
    { stdio: ['ignore', 'ignore', 'inherit'] },
  )
  return out
}
