// Чтение тела запроса потоком с пределом: Content-Length не заменяет счёт реальных байтов, а formData() читает всё тело в память.
/** Бросает чтение, как только тело больше `limit`; isTooLarge — тело оборвано, байты не возвращаются. */
export async function readBodyUpTo(request: Request, limit: number): Promise<{ bytes: Uint8Array<ArrayBuffer>; isTooLarge: boolean }> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      return { bytes: new Uint8Array(0), isTooLarge: true };
    }
    chunks.push(value);
  }
  return { bytes: new Uint8Array(Buffer.concat(chunks)), isTooLarge: false };
}
