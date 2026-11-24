'use client';
// components/IdentityPhoto.tsx
// Takes the identity photo: step 'join' (entering the waiting room) and step 'entry' (entering the exam room).
import { useEffect, useRef, useState } from 'react';
import { isBlank, measure, PICTURE_PROBLEM } from '@/utils/cameraPicture';

type Props = { examId: string; step: 'join' | 'entry'; onDone: () => void };

export default function IdentityPhoto({ examId, step, onDone }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' } })
      .then((s) => { streamRef.current = s; if (videoRef.current) videoRef.current.srcObject = s; })
      .catch((e) => setError(e?.name === 'NotFoundError'
        ? 'No webcam was found on this computer. This exam needs a working webcam: use a computer with one, or ask your teacher.'
        : 'The camera could not start. Allow it in the address bar, then reload the page.'));
    return () => streamRef.current?.getTracks().forEach((t) => t.stop()); // camera light off afterwards
  }, []);

  function take() {
    const v = videoRef.current;
    if (!v || !v.videoWidth) { setError(PICTURE_PROBLEM.no_frames); return; }
    // a black / covered / virtual-camera picture can't prove who is taking the exam
    const [mean, spread] = measure(v);
    if (isBlank(mean, spread)) { setError(PICTURE_PROBLEM.blank); return; }
    setError('');
    const canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = Math.round((v.videoHeight / v.videoWidth) * 480);
    canvas.getContext('2d')?.drawImage(v, 0, 0, canvas.width, canvas.height);
    setPhoto(canvas.toDataURL('image/jpeg', 0.8));
  }

  async function use() {
    if (!photo) return;
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/student/exams/${examId}/snapshots`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'camera', reason: step === 'join' ? 'id_join' : 'id_entry', image: photo }),
      });
      const d = await res.json();
      if (!res.ok) { setError(d.error ?? 'Could not save the photo'); return; }
      onDone();
    } catch {
      setError('Could not reach the server');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-md text-center">
      <p className="text-lg font-bold">{step === 'join' ? 'Identity photo (1 of 2)' : 'Identity photo (2 of 2)'}</p>
      <p className="mb-3 text-sm opacity-70">
        Look at the camera with your face clearly visible. {step === 'join'
          ? 'This photo is saved with your exam so your teacher can check it is you.'
          : 'A second check that the same person is now taking the exam.'}
      </p>
      {/* the live picture stays mounted so "Retake" works instantly */}
      <video ref={videoRef} autoPlay muted playsInline
        className={`mx-auto w-full rounded-lg bg-black ${photo ? 'hidden' : ''}`} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {photo && <img src={photo} alt="Your photo" className="mx-auto w-full rounded-lg" />}
      {error && <p className="mt-2 text-sm text-red-500">{error}</p>}
      <div className="mt-3 flex justify-center gap-2">
        {!photo ? (
          <button onClick={take} className="auth-button px-6 py-2">Take photo</button>
        ) : (
          <>
            <button onClick={() => setPhoto(null)} className="rounded border px-4 py-2">Retake</button>
            <button onClick={use} disabled={busy} className="auth-button px-6 py-2">{busy ? 'Saving…' : 'Use this photo'}</button>
          </>
        )}
      </div>
    </div>
  );
}