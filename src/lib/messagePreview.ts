import { customEmojiFallback } from './customEmoji';

// Keep concealed text out of summaries and notifications.
export function messagePreview(text: string | null | undefined) {
  return customEmojiFallback((text || '').replace(/\|\|[^|\n]+\|\|/g, '••••••'));
}
