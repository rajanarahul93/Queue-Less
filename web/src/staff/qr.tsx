import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { useApi } from '../lib';

/**
 * The address phones should use. A reception PC opened at localhost would otherwise
 * print QR codes pointing at "localhost", which no phone can reach.
 */
export function useBaseUrl() {
  const net = useApi<{ publicUrl: string | null; lan: string[] }>('/api/staff/network');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const port = location.port ? `:${location.port}` : '';
  const options = [
    ...(net.data?.publicUrl ? [net.data.publicUrl.replace(/\/$/, '')] : []),
    ...(!local ? [location.origin] : []),
    ...(net.data?.lan ?? []).map((ip) => `${location.protocol}//${ip}${port}`),
    location.origin,
  ].filter((v, i, a) => a.indexOf(v) === i);
  return { base: options[0], options, isLocalOnly: local && !net.data?.publicUrl && !net.data?.lan.length };
}

/** QR code rendered locally (no external service). */
export function QR({ value, size = 160, className }: { value: string; size?: number; className?: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => { QRCode.toDataURL(value, { margin: 1, width: size * 2, errorCorrectionLevel: 'M' }).then(setSrc).catch(() => setSrc('')); }, [value, size]);
  return src ? <img src={src} width={size} height={size} alt={`QR code for ${value}`} className={className} /> : <div style={{ width: size, height: size }} />;
}

export async function downloadQr(value: string, filename: string) {
  const url = await QRCode.toDataURL(value, { margin: 2, width: 1024, errorCorrectionLevel: 'M' });
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
}

export function printSlip() {
  document.body.classList.add('printing-slip');
  const done = () => { document.body.classList.remove('printing-slip'); window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  window.print();
  setTimeout(done, 1000);
}
