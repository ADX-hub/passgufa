import { fromBase64Url, toBase64Url } from '../crypto/bytes.ts'
import { pictureTypeOf, type Picture, type PictureType } from './model.ts'
import { UserError } from './userError.ts'

export const MAX_PICTURE_BYTES = 10 * 1024 * 1024
const SIZE = 128
/** Leaves room for encryption within the server's 64 KB limit. */
const MAX_RESULT_BYTES = 30_000

/** Refuses anything that is not a PNG, JPEG or WebP, going by its contents. */
export async function checkPicture(file: Blob): Promise<PictureType> {
  if (file.size > MAX_PICTURE_BYTES) throw new UserError('That picture is too big. Choose one under 10 MB.')
  const type = pictureTypeOf(new Uint8Array(await file.slice(0, 16).arrayBuffer()))
  if (type === null) throw new UserError('Choose a PNG, JPEG or WebP picture.')
  return type
}

function toBlob(canvas: HTMLCanvasElement, type: PictureType, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new UserError("That picture couldn't be used."))), type, quality),
  )
}

/**
 * Draws the picture again as a 128px square. Only the visible dots are kept,
 * so location, camera details and anything else hidden in the file is gone.
 */
export async function preparePicture(file: Blob): Promise<Picture> {
  const type = await checkPicture(file)
  let source: ImageBitmap
  try {
    source = await createImageBitmap(new Blob([file], { type }))
  } catch {
    throw new UserError("That picture couldn't be opened. It may be damaged.")
  }
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const context = canvas.getContext('2d')!
  context.imageSmoothingQuality = 'high'
  const side = Math.min(source.width, source.height)
  const draw = () =>
    context.drawImage(source, (source.width - side) / 2, (source.height - side) / 2, side, side, 0, 0, SIZE, SIZE)
  draw()

  // Safari cannot make WebP and gives a PNG instead, which can be too big.
  let blob = await toBlob(canvas, 'image/webp', 0.85)
  if (blob.size > MAX_RESULT_BYTES) {
    context.fillStyle = '#fff'
    context.fillRect(0, 0, SIZE, SIZE)
    draw()
    blob = await toBlob(canvas, 'image/jpeg', 0.8)
  }
  source.close()
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const result = pictureTypeOf(bytes)
  if (result === null) throw new UserError("That picture couldn't be used.")
  return { kind: 'picture', type: result, data: toBase64Url(bytes) }
}

let addresses = new Map<Picture, string>()

/** A temporary address in memory that this page alone can show. */
export function pictureAddress(picture: Picture): string {
  let address = addresses.get(picture)
  if (address === undefined) {
    address = URL.createObjectURL(new Blob([fromBase64Url(picture.data)], { type: picture.type }))
    addresses.set(picture, address)
  }
  return address
}

/** Call when locking, so the decrypted pictures can be dropped from memory. */
export function forgetPictures(): void {
  for (const address of addresses.values()) URL.revokeObjectURL(address)
  addresses = new Map()
}
