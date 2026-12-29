import { copyText } from '../utils/clipboard'

/** Copies a cURL command to the clipboard and toasts the outcome. */
export function useCopyCurl() {
  const { t } = useI18n()
  const toast = useToast()

  return async function copyCurl(text: string): Promise<void> {
    if (await copyText(text)) {
      toast.add({
        title: t('api.request.curl_copied'),
        color: 'success',
        icon: 'i-ph-check',
      })
    } else {
      toast.add({ title: t('api.request.copy_failed'), color: 'warning' })
    }
  }
}
