// Keep concealed text out of summaries and notifications.
export function messagePreview(text: string | null | undefined) {
  return (text || '').replace(/\|\|[^|\n]+\|\|/g, '••••••');
}
