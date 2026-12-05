import QRCode from 'qrcode';

/** QR со ссылкой на карточку документа: data-адрес PNG для `<img>`. Ссылка — абсолютная (адрес приложения + путь). */
export function qrDataUrl(url: string): Promise<string> {
  return QRCode.toDataURL(url, { margin: 0, width: 240, errorCorrectionLevel: 'M' });
}
