import { FileCode, FileText, Image, X } from 'lucide-react'
import { useT } from '../../i18n'
import { Button } from './button'
import { viewImage } from '../ImageLightbox'

interface AttachmentProps {
  name: string
  path: string
  image: boolean
  preview?: string
  size?: number
  onRemove: () => void
}

function sizeLabel(bytes: number): string {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 ** 2) return Math.ceil(bytes / 1024) + ' KB'
  return (bytes / 1024 ** 2).toFixed(1) + ' MB'
}

export function Attachment({ name, path, image, preview, size, onRemove }: AttachmentProps): JSX.Element {
  const t = useT()
  const ext = name.match(/\.([a-z0-9]{1,10})$/i)?.[1]?.toUpperCase()
  const Icon = image ? Image : /^(TSX?|JSX?|PY|RS|GO|TF|SVELTE|JSON|CSS|HTML)$/.test(ext ?? '') ? FileCode : FileText
  const meta = [ext, size != null && sizeLabel(size)].filter(Boolean).join(' · ')
  const remove = t('chat.removeAttachment')
  return (
    <div className="ui-attachment" title={path}>
      {image && preview ? (
        <button type="button" className="ui-attachment-preview" aria-label={t('clichat.previewFile', { name })}
          onClick={(e) => viewImage({ src: preview, name, doc: e.currentTarget.ownerDocument })}>
          <img src={preview} alt="" />
        </button>
      ) : <Icon size={18} aria-hidden />}
      <div className="ui-attachment-info">
        <span>{name}</span>
        {meta && <small>{meta}</small>}
      </div>
      <Button type="button" variant="ghost" aria-label={remove + ' ' + name} title={remove} onClick={onRemove}>
        <X size={13} />
      </Button>
    </div>
  )
}
