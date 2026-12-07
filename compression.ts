export type Format = 'image/jpeg' | 'image/png' | 'image/webp'
type Size = { width: number; height: number }
export type Result = Size & { blob: Blob }

export const formats = {
  'image/jpeg': { label: 'JPEG', extension: 'jpg' },
  'image/png': { label: 'PNG', extension: 'png' },
  'image/webp': { label: 'WebP', extension: 'webp' },
}

export async function detectFormat(file: File): Promise<Format> {
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer())
  const ascii = new TextDecoder().decode(bytes)
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg'
  if (bytes[0] === 137 && ascii.slice(1, 8) === 'PNG\r\n\x1a\n') return 'image/png'
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return 'image/webp'
  throw new Error('请选择 JPG、PNG 或 WebP 图片。')
}

export function fit(size: Size, longest: number): Size {
  const scale = Math.min(1, longest / Math.max(size.width, size.height))
  return { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) }
}

export function createEncoder(bitmap: ImageBitmap, format: Format) {
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d', { alpha: format !== 'image/jpeg' })
  if (!context) throw new Error('此浏览器无法创建图片画布。')

  return async ({ width, height }: Size, quality: number): Promise<Result> => {
    // 同一尺寸只绘制一次，后续试编码可复用画布。
    if (!canvas.dataset.drawn || canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      if (format === 'image/jpeg') {
        context.fillStyle = '#fff'
        context.fillRect(0, 0, width, height)
      }
      context.imageSmoothingQuality = 'high'
      context.drawImage(bitmap, 0, 0, width, height)
      canvas.dataset.drawn = 'true'
    }

    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, format, quality))
    if (!blob || blob.type !== format) throw new Error('当前浏览器无法导出所选格式，请更换格式。')
    return { blob, width, height }
  }
}

export async function compressToTarget(
  source: Size, format: Format, limit: number, resize: boolean,
  encode: ReturnType<typeof createEncoder>, cancelled: () => boolean,
): Promise<Result> {
  const longest = Math.max(source.width, source.height)
  const minimum = Math.min(longest, 64)
  let edge = longest
  let smallest: Result | undefined

  async function attempt(size: Size, quality: number) {
    if (cancelled()) throw new DOMException('已取消', 'AbortError')
    const result = await encode(size, quality)
    if (!smallest || result.blob.size < smallest.blob.size) smallest = result
    return result
  }

  for (let step = 0; step < 8; step++) {
    const size = fit(source, edge)
    const high = await attempt(size, 0.95)
    if (high.blob.size <= limit) return high

    let low = high
    if (format !== 'image/png') {
      low = await attempt(size, 0.35)
      if (low.blob.size <= limit) {
        let best = low
        let left = 35
        let right = 95
        // 编码大小可能局部波动，只返回实际测得达标的候选。
        for (let i = 0; i < 6 && right - left > 1; i++) {
          const quality = Math.floor((left + right) / 2)
          const candidate = await attempt(size, quality / 100)
          if (candidate.blob.size <= limit) {
            best = candidate
            left = quality
          } else {
            right = quality
          }
        }
        return best
      }
    }

    if (!resize || edge === minimum) return smallest!
    const ratio = Math.min(0.8, Math.sqrt(limit / low.blob.size))
    edge = step === 6 ? minimum : Math.max(minimum, Math.floor(edge * ratio))
  }
  return smallest!
}
