// Подписи чисел разделки и выпуска для экрана и карточки: чистые функции, безопасны и для сервера, и для браузера.

/** «+2,5» / «−1»: знак минуса типографский, как в карточке документа. */
export const signedNumber = (value: number, format: (v: number) => string): string =>
  value > 0 ? `+${format(value)}` : value < 0 ? `−${format(Math.abs(value))}` : format(0);
