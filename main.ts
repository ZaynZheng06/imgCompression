import './style.css'
import { compressToTarget, createEncoder, detectFormat, fit, formats, type Format, type Result } from './compression'

function element<T extends HTMLElement>(id: string) {
  return document.getElementById(id) as T
}

const fileInput = element<HTMLInputElement>('file')
const drop = element<HTMLButtonElement>('drop')
const replace = element<HTMLButtonElement>('replace')
const form = element<HTMLFormElement>('settings')
const controls = element<HTMLFieldSetElement>('controls')
const target = element<HTMLInputElement>('target')
const resize = element<HTMLInputElement>('resize')
const longest = element<HTMLInputElement>('longest')
const quality = element<HTMLInputElement>('quality')
const format = element<HTMLSelectElement>('format')
const status = element('status')
const original = element<HTMLImageElement>('original')
const output = element<HTMLImageElement>('output')
const download = element<HTMLAnchorElement>('download')
const downloadOriginal = element<HTMLAnchorElement>('downloadOriginal')
let source: { file: File; bitmap: ImageBitmap; format: Format } | undefined
let originalUrl = ''
let outputUrl = ''
let revision = 0

function kb(bytes: number) {
  return (bytes / 1024).toFixed(2) + ' KB'
}

function message(text = '', tone = '') {
  status.hidden = !text
  status.textContent = text
  status.dataset.tone = tone
}

function clearResult() {
  URL.revokeObjectURL(outputUrl)
  outputUrl = ''
  output.removeAttribute('src')
  element('outputFigure').hidden = true
  download.hidden = true
  download.removeAttribute('href')
  downloadOriginal.hidden = true
}

function targetMode() {
  return new FormData(form).get('mode') === 'target'
}

function selectedFormat(): Format | undefined {
  return format.value === 'original' ? source?.format : format.value as Format
}

function updateFields() {
  const automatic = form.querySelector<HTMLInputElement>('[value="target"]')!.checked
  element('targetFields').hidden = !automatic
  element('manualFields').hidden = automatic
  target.disabled = !automatic
  longest.disabled = automatic
  const mime = selectedFormat()
  element('qualityField').hidden = mime === 'image/png'
  element('qualityValue').textContent = quality.value
  const note = element('formatNote')
  note.textContent = mime === 'image/jpeg' ? 'JPEG 会将透明区域填充为白色。' : ''
  note.hidden = !note.textContent
}

async function load(file: File) {
  const current = ++revision
  controls.disabled = true
  clearResult()
  message('正在读取图片…')
  try {
    if (file.size > 32 * 1024 ** 2) throw new Error('请选择 32 MB 以内的图片。')
    const mime = await detectFormat(file)
    const bitmap = await createImageBitmap(file.slice(0, file.size, mime))
    if (current !== revision || bitmap.width * bitmap.height > 24_000_000 || Math.max(bitmap.width, bitmap.height) > 16384) {
      bitmap.close()
      if (current !== revision) return
      throw new Error('图片尺寸过大，请选择 2400 万像素以内且单边不超过 16384 像素的图片。')
    }
    source?.bitmap.close()
    URL.revokeObjectURL(originalUrl)
    source = { file, bitmap, format: mime }
    originalUrl = URL.createObjectURL(file.slice(0, file.size, mime))
    original.src = originalUrl
    downloadOriginal.href = originalUrl
    downloadOriginal.download = file.name
    element('originalInfo').textContent = bitmap.width + ' × ' + bitmap.height + ' · ' + kb(file.size)
    element('originalDimensions').textContent =
      '原图 ' + bitmap.width + ' × ' + bitmap.height + ' 像素，最长边 ' + Math.max(bitmap.width, bitmap.height) + ' 像素'
    drop.hidden = true
    replace.hidden = false
    element('previews').hidden = false
    updateFields()
    message()
  } catch (error) {
    if (current === revision) {
      message(error instanceof DOMException ? '无法读取这张图片，请检查文件后重试。' : (error as Error).message, 'warning')
    }
  } finally {
    if (current === revision) controls.disabled = !source
  }
}

drop.onclick = replace.onclick = () => fileInput.click()
fileInput.onchange = () => {
  const file = fileInput.files?.[0]
  if (file) void load(file)
  fileInput.value = ''
}
const workspace = drop.closest('section')!
workspace.ondragover = (event) => {
  event.preventDefault()
  workspace.classList.add('dragging')
}
workspace.ondragleave = (event) => {
  if (!workspace.contains(event.relatedTarget as Node | null)) workspace.classList.remove('dragging')
}
workspace.ondrop = (event) => {
  event.preventDefault()
  workspace.classList.remove('dragging')
  const file = event.dataTransfer?.files[0]
  if (file) void load(file)
}

function settingsChanged() {
  updateFields()
  clearResult()
  message()
}

form.oninput = settingsChanged
form.querySelectorAll<HTMLButtonElement>('[data-target-delta]').forEach((button) => {
  button.onclick = () => {
    const current = Number.isFinite(target.valueAsNumber) ? target.valueAsNumber : Number(target.defaultValue)
    const next = current + Number(button.dataset.targetDelta)
    target.valueAsNumber = Number(Math.min(Number(target.max), Math.max(Number(target.min), next)).toFixed(2))
    settingsChanged()
  }
})

form.onsubmit = async (event) => {
  event.preventDefault()
  const mime = selectedFormat()
  if (!source || !mime || controls.disabled || !form.reportValidity()) return
  const { file, bitmap, format: inputFormat } = source
  const limit = targetMode() ? Math.floor(target.valueAsNumber * 1024) : undefined
  const current = ++revision
  clearResult()
  controls.disabled = true
  message('正在压缩图片…')

  try {
    let result: Result
    const originalFits = limit !== undefined && mime === inputFormat && file.size <= limit
    if (originalFits) {
      result = { blob: file, width: bitmap.width, height: bitmap.height }
    } else {
      const encode = createEncoder(bitmap, mime)
      result = limit === undefined
        ? await encode(fit(bitmap, longest.valueAsNumber || Math.max(bitmap.width, bitmap.height)), quality.valueAsNumber / 100)
        : await compressToTarget(bitmap, mime, limit, resize.checked, encode, () => current !== revision)
    }
    if (current !== revision) return

    outputUrl = originalFits ? '' : URL.createObjectURL(result.blob)
    output.src = outputUrl || originalUrl
    download.href = output.src
    download.download = originalFits ? file.name : file.name.replace(/\.[^.]+$/, '') + '-compressed.' + formats[mime].extension
    const bytes = result.blob.size
    element('outputInfo').textContent = result.width + ' × ' + result.height + ' · ' + kb(bytes)
    element('outputFigure').hidden = false
    download.hidden = false
    downloadOriginal.hidden = originalFits || (bytes < file.size && (limit === undefined || bytes <= limit))

    if (originalFits) {
      download.textContent = '下载原图'
      message('原图已达标，保留原始文件。', 'success')
    } else if (limit !== undefined && bytes > limit) {
      download.textContent = '下载当前版本'
      message('未达标。本次最小结果为 ' + kb(bytes) + '，超出 ' + (bytes - limit) + ' 字节。' +
        (resize.checked ? '可以更换格式或提高大小上限后重试。' : '可以允许自动缩小尺寸或更换格式。'), 'warning')
    } else {
      download.textContent = '下载压缩结果'
      const change = Math.abs((1 - bytes / file.size) * 100).toFixed(1) + '%'
      const detail = bytes === file.size ? '体积与原图相同。' : (bytes < file.size ? '体积减少 ' : '体积增加 ') + change + '。'
      message((limit === undefined ? '已生成结果。' : '已达标。') + detail, bytes > file.size ? 'warning' : 'success')
    }
  } catch (error) {
    if (current === revision) message((error as Error).message || '压缩失败，请重试。', 'warning')
  } finally {
    if (current === revision) controls.disabled = false
  }
}

updateFields()
