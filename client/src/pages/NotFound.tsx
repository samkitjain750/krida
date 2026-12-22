import { Link } from 'react-router-dom';
import { BrandLockup, PlayBackdrop } from '@/components/brand/Brand';
import { Button } from '@/components/ui/button';

export default function NotFoundPage() {
  return (
    <main className="min-h-dvh grid place-items-center p-6 text-center">
      <PlayBackdrop />
      <div>
        <BrandLockup className="justify-center" />
        <h1 className="mt-10 font-display text-4xl font-semibold text-white">This page went missing</h1>
        <p className="mt-3 text-lg text-white/70">The link may be old, or the game may have ended.</p>
        <Button asChild size="lg" className="mt-8"><Link to="/">Back to Krida</Link></Button>
      </div>
    </main>
  );
}
