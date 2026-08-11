import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'WearDash — self-hosted',
  description:
    'Pair your WearDash watch and push a YAML config, end-to-end encrypted.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang='en'>
      <body>{children}</body>
    </html>
  );
}
