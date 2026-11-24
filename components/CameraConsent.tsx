'use client';
// components/CameraConsent.tsx
// Shown in the ready room when an exam uses the camera or microphone.
// The student must test their devices AND agree before the Enter button works (PDPA: clear, informed consent).
import { useEffect, useRef, useState } from 'react';
import { checkPicture, PICTURE_PROBLEM } from '@/utils/cameraPicture';

type Props = {
  camera: boolean;
  microphone: boolean;
  snapshots: boolean;
  onReady: (ready: boolean) => void;
};

export default function CameraConsent({ camera, microphone, snapshots, onReady }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  // 'checking': the camera opened, now making sure it shows a real picture (not black / covered / a virtual camera)
  const [test, setTest] = useState<'idle' | 'checking' | 'ok' | 'error'>('idle');
  const [preview, setPreview] = useState(false);   // show the video (also when it is black, so the student sees why)
  const [problem, setProblem] = useState('');
  const [agreed, setAgreed] = useState(false);

  useEffect(() => { onReady(test === 'ok' && agreed); }, [test, agreed, onReady]);
  useEffect(() => () => streamRef.current?.getTracks().forEach((t) => t.stop()), []); // camera off when leaving

  async function runTest() {
    setProblem('');
    setPreview(false);
    try {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      const s = await navigator.mediaDevices.getUserMedia({ video: camera, audio: microphone });
      streamRef.current = s;
      if (videoRef.current) videoRef.current.srcObject = s;
      if (camera) {
        // opening is not enough: the camera must show a real picture
        setTest('checking');
        setPreview(true);
        const result = videoRef.current ? await checkPicture(videoRef.current) : 'no_frames';
        if (streamRef.current !== s) return;   // "Test again" was clicked meanwhile
        if (result !== 'ok') { setTest('error'); setProblem(PICTURE_PROBLEM[result]); return; }
      }
      setTest('ok');
    } catch (e: any) {
      setTest('error');
      setProblem(
        e?.name === 'NotAllowedError' ? 'Access was blocked. Click the camera icon in the address bar, allow it, then test again.'
        : e?.name === 'NotFoundError'
          ? (camera ? 'No webcam was found on this computer. This exam needs a working webcam: use a computer with one, or ask your teacher.'
            : 'No microphone was found on this computer.')
        : e?.name === 'NotReadableError' ? 'Another app (Zoom, Teams, LINE…) is using the camera. Close it, then test again.'
        : 'The camera could not start. Try another browser (Chrome or Edge).');
    }
  }

  const devices = [camera && 'camera', microphone && 'microphone'].filter(Boolean).join(' and ');

  return (
    <section className="mt-6 rounded-lg border p-4 text-left text-sm">
      <h2 className="mb-2 font-semibold">This exam uses your {devices}</h2>

      <div className="flex flex-wrap items-start gap-4">
        <video ref={videoRef} autoPlay muted playsInline
          className={`h-32 w-44 rounded bg-black object-cover ${camera && preview ? '' : 'hidden'}`} />
        <div className="flex-1 space-y-2">
          <button type="button" onClick={runTest} disabled={test === 'checking'} className="rounded border px-3 py-1">
            {test === 'ok' ? '✔ Working. Test again' : test === 'checking' ? 'Checking the picture…'
              : test === 'error' ? 'Test again' : `Test my ${devices}`}
          </button>
          {problem && <p className="text-red-500">{problem}</p>}
          {test === 'ok' && camera && <p className="opacity-70">Make sure your whole face is visible and the room is bright enough.</p>}
        </div>
      </div>

      <div className="mt-3 rounded border p-3 opacity-90">
        <p className="mb-1 font-medium">What is collected</p>
        <ul className="list-disc space-y-0.5 pl-5">
          {camera && <li>Your camera is checked <b>in your browser</b> during the exam (face visible, one person, no phone).</li>}
          {microphone && <li>Your microphone is checked <b>in your browser</b> for talking during the exam.</li>}
          <li>Only <b>events</b> are saved (for example &quot;no face for 20 s&quot;), not a video recording.</li>
          {snapshots && <li>A few <b>random snapshots</b> are taken during the exam and saved.</li>}
          <li>Only your teacher sees these, to review your exam. Nothing is decided automatically.</li>
        </ul>
      </div>

      <label className="mt-3 flex items-start gap-2">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-1" />
        <span>I understand and agree to this monitoring for this exam.</span>
      </label>
    </section>
  );
}