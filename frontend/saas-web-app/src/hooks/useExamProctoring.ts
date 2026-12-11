import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, keycloak } from '../api/client';

export interface ExamViolation {
  event_type: string;
  timestamp: string;
  details: Record<string, any>;
}

interface UseExamProctoringOptions {
  enabled: boolean;
  studentId?: string;
  examId?: string;
  maxStrikes?: number;
  screenStream?: MediaStream | null;
  requireFullscreen?: boolean;
  onAutoSubmit?: () => void;
  onViolation?: (violation: ExamViolation) => void;
  onMobileDetected?: () => void;
}

export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return (
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) ||
    (navigator.maxTouchPoints > 0 && /Mobi|Android/i.test(ua))
  );
}

export function supportsScreenCapture(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    !!navigator.mediaDevices &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function' &&
    !isMobileDevice()
  );
}

export async function requestEntireScreenShare(): Promise<{
  stream?: MediaStream;
  error?: string;
}> {
  if (!supportsScreenCapture()) {
    return {
      error:
        'Screen sharing is required and is only supported on Desktop/Laptop browsers (Chrome, Edge, or Firefox).',
    };
  }
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: {
        displaySurface: 'monitor',
      } as MediaTrackConstraints,
      audio: false,
    });
    const track = stream.getVideoTracks()[0];
    const settings = track?.getSettings?.() as MediaTrackSettings & { displaySurface?: string };
    // Enforce "Entire Screen" when browser exposes displaySurface
    if (settings?.displaySurface && settings.displaySurface !== 'monitor') {
      stream.getTracks().forEach((t) => t.stop());
      return {
        error:
          'Please select "Entire Screen" (not a single tab or window) when sharing your screen.',
      };
    }
    return { stream };
  } catch (err: any) {
    const name = err?.name || '';
    if (name === 'NotAllowedError' || name === 'AbortError') {
      return {
        error: 'Screen share permission is required before starting the assessment.',
      };
    }
    return {
      error: err?.message || 'Could not start screen sharing.',
    };
  }
}

export async function enterExamFullscreen(): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen();
    }
    return !!document.fullscreenElement;
  } catch {
    return false;
  }
}

export async function exitExamFullscreen(): Promise<void> {
  if (typeof document === 'undefined') return;
  try {
    if (document.fullscreenElement && document.exitFullscreen) {
      await document.exitFullscreen();
    }
  } catch {
    // ignore fullscreen exit errors
  }
}

export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  try {
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // ignore
      }
    });
  } catch {
    // ignore
  }
}

// In-browser exam lockdown + screen-share screenshot capture:
// - Keeps the shared screen MediaStream in memory (no continuous video recording)
// - Captures a compressed JPEG screenshot to MinIO (via /proctoring/snapshots)
//   on ANY malpractice event (tab switch, blur, copy/paste, devtools, fullscreen exit)
// - Logs violations to /proctoring/violations and auto-submits after 3 strikes.
export function useExamProctoring({
  enabled,
  studentId,
  examId,
  maxStrikes = 3,
  screenStream = null,
  requireFullscreen = true,
  onAutoSubmit,
  onViolation,
  onMobileDetected,
}: UseExamProctoringOptions) {
  const [strikes, setStrikes] = useState(0);
  const [lastViolation, setLastViolation] = useState<ExamViolation | null>(null);
  const [autoSubmitted, setAutoSubmitted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(true);
  const [isScreenShared, setIsScreenShared] = useState(!!screenStream);
  const [screenshotCount, setScreenshotCount] = useState(0);

  const strikesRef = useRef(0);
  const autoSubmittedRef = useRef(false);
  const startedAtRef = useRef(0);
  const lastFocusStrikeAtRef = useRef(0);
  const lastEventAtRef = useRef<Record<string, number>>({});
  const hiddenVideoRef = useRef<HTMLVideoElement | null>(null);
  const cbRef = useRef({ onAutoSubmit, onViolation });
  cbRef.current = { onAutoSubmit, onViolation };

  // Bind screenStream to an offscreen <video> element for frame-grabbing on malpractice
  useEffect(() => {
    if (!enabled || !screenStream) {
      setIsScreenShared(false);
      if (hiddenVideoRef.current) {
        hiddenVideoRef.current.srcObject = null;
      }
      return;
    }

    const videoTrack = screenStream.getVideoTracks()[0];
    setIsScreenShared(!!videoTrack && videoTrack.readyState === 'live');

    if (typeof document !== 'undefined') {
      const video = hiddenVideoRef.current || document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = screenStream;
      video.play().catch(() => {});
      hiddenVideoRef.current = video;
    }

    const onTrackEnded = () => {
      setIsScreenShared(false);
      if (enabled && !autoSubmittedRef.current) {
        sendViolation('screen_share_stopped', { reason: 'user_stopped_screen_share' });
      }
    };

    if (videoTrack) {
      videoTrack.addEventListener('ended', onTrackEnded);
    }

    return () => {
      if (videoTrack) {
        videoTrack.removeEventListener('ended', onTrackEnded);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, screenStream]);

  const captureMalpracticeScreenshot = useCallback(
    (eventType: string, timestamp: string, details: Record<string, any>) => {
      const video = hiddenVideoRef.current;
      const track = screenStream?.getVideoTracks?.()[0];
      if (!video || !track || track.readyState !== 'live' || video.videoWidth <= 0 || video.videoHeight <= 0) {
        return;
      }

      try {
        const maxWidth = 1280;
        const scale = video.videoWidth > maxWidth ? maxWidth / video.videoWidth : 1;
        const width = Math.max(1, Math.round(video.videoWidth * scale));
        const height = Math.max(1, Math.round(video.videoHeight * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.drawImage(video, 0, 0, width, height);

        // Burn permanent proof watermark (exact IST time, violation type, student ID/email)
        try {
          const istLabel = new Date(timestamp).toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
          });
          const tokenInfo = (keycloak?.tokenParsed || {}) as Record<string, any>;
          const userLabel = tokenInfo.email || tokenInfo.preferred_username || studentId || keycloak?.subject || '';
          const eventLabel = eventType.replace(/_/g, ' ').toUpperCase();
          const watermarkText = `${eventLabel}  |  ${istLabel} IST${userLabel ? `  |  ${userLabel}` : ''}`;

          const barH = Math.max(28, Math.round(height * 0.045));
          ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
          ctx.fillRect(0, height - barH, width, barH);
          ctx.fillStyle = '#fbbf24';
          const fontSize = Math.max(12, Math.min(18, Math.round(barH * 0.52)));
          ctx.font = `bold ${fontSize}px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`;
          ctx.textBaseline = 'middle';
          ctx.fillText(watermarkText, 12, height - barH / 2, width - 24);
        } catch {
          // Proceed with clean image if font/locale formatting fails
        }

        const imageBase64 = canvas.toDataURL('image/jpeg', 0.62);
        if (!imageBase64 || imageBase64.length < 100) return;

        setScreenshotCount((prev) => prev + 1);

        apiClient
          .post('/proctoring/snapshots', {
            student_id: studentId || keycloak.subject || '',
            exam_id: examId || '',
            event_type: eventType,
            timestamp,
            image_base64: imageBase64,
            details,
          })
          .catch(() => {});
      } catch {
        // Never block exam flow if canvas snapshot capture fails
      }
    },
    [screenStream, studentId, examId],
  );

  const sendViolation = useCallback(
    (eventType: string, details: Record<string, any> = {}) => {
      if (!enabled || autoSubmittedRef.current) return;

      const now = Date.now();
      // Coalesce focus/share transitions firing within 1000ms (e.g. Alt+Tab or clicking Stop Sharing)
      if (
        eventType === 'tab_switch' ||
        eventType === 'window_blur' ||
        eventType === 'screen_share_stopped'
      ) {
        if (now - lastFocusStrikeAtRef.current < 1000) {
          return;
        }
        lastFocusStrikeAtRef.current = now;
      } else if (
        eventType === 'right_click_attempt' ||
        eventType === 'copy_attempt' ||
        eventType === 'cut_attempt' ||
        eventType === 'paste_attempt' ||
        eventType === 'devtools_attempt'
      ) {
        // Prevent accidental rapid double right-clicks / key repeats from burning 2 strikes at once
        const prev = lastEventAtRef.current[eventType] || 0;
        if (now - prev < 1500) {
          return;
        }
        lastEventAtRef.current[eventType] = now;
      }

      const deviceType = isMobileDevice() ? 'mobile' : 'desktop';
      const timestamp = new Date().toISOString();
      const enrichedDetails = { ...details, device_type: deviceType };
      const violation: ExamViolation = {
        event_type: eventType,
        timestamp,
        details: enrichedDetails,
      };

      setLastViolation(violation);
      const nextStrikes = strikesRef.current + 1;
      strikesRef.current = nextStrikes;
      setStrikes(nextStrikes);
      cbRef.current.onViolation?.(violation);

      // Capture screenshot immediately from active screen share before posting
      captureMalpracticeScreenshot(eventType, timestamp, enrichedDetails);

      apiClient
        .post('/proctoring/violations', {
          student_id: studentId || keycloak.subject || '',
          exam_id: examId || '',
          event_type: eventType,
          timestamp,
          details: enrichedDetails,
        })
        .catch(() => {});
    },
    [enabled, studentId, examId, captureMalpracticeScreenshot],
  );

  useEffect(() => {
    if (!enabled) return;
    startedAtRef.current = Date.now();
    lastFocusStrikeAtRef.current = 0;
    lastEventAtRef.current = {};
    autoSubmittedRef.current = false;
    strikesRef.current = 0;
    setStrikes(0);
    setLastViolation(null);
    setAutoSubmitted(false);
    setScreenshotCount(0);
    setIsFullscreen(!!document.fullscreenElement || !requireFullscreen);

    if (isMobileDevice()) {
      sendViolation('mobile_device_detected', {
        device_type: 'mobile',
        user_agent: navigator.userAgent,
        screen: `${screen.width}x${screen.height}`,
      });
      onMobileDetected?.();
    }

    const onVisibility = () => {
      if (document.hidden) sendViolation('tab_switch', { state: 'hidden' });
    };
    const onBlur = () => sendViolation('window_blur', { reason: 'window_lost_focus' });
    const onCopy = () => sendViolation('copy_attempt');
    const onCut = () => sendViolation('cut_attempt');
    const onPaste = () => sendViolation('paste_attempt');
    const onContextMenu = (e: Event) => {
      e.preventDefault();
      sendViolation('right_click_attempt');
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const kc = e.keyCode;
      if (
        kc === 123 ||
        (e.ctrlKey && e.shiftKey && (kc === 73 || kc === 74 || kc === 67)) ||
        (e.ctrlKey && kc === 85)
      ) {
        e.preventDefault();
        sendViolation('devtools_attempt', { keyCode: kc });
      }
    };
    const onFullscreenChange = () => {
      const active = !!document.fullscreenElement;
      setIsFullscreen(active);
      // Grace period during initial fullscreen transition right when exam mounts
      if (requireFullscreen && !active && Date.now() - startedAtRef.current > 1500) {
        sendViolation('fullscreen_exit', { reason: 'exited_fullscreen' });
      }
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    document.addEventListener('copy', onCopy);
    document.addEventListener('cut', onCut);
    document.addEventListener('paste', onPaste);
    document.addEventListener('contextmenu', onContextMenu);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('fullscreenchange', onFullscreenChange);
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('copy', onCopy);
      document.removeEventListener('cut', onCut);
      document.removeEventListener('paste', onPaste);
      document.removeEventListener('contextmenu', onContextMenu);
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [enabled, requireFullscreen, sendViolation, onMobileDetected]);

  useEffect(() => {
    if (!enabled || autoSubmittedRef.current) return;
    if (strikes >= maxStrikes) {
      autoSubmittedRef.current = true;
      setAutoSubmitted(true);
      cbRef.current.onAutoSubmit?.();
    }
  }, [enabled, strikes, maxStrikes]);

  const requestFullscreenAgain = useCallback(async () => {
    const ok = await enterExamFullscreen();
    setIsFullscreen(ok || !!document.fullscreenElement);
    return ok;
  }, []);

  const reset = useCallback(() => {
    autoSubmittedRef.current = false;
    strikesRef.current = 0;
    setStrikes(0);
    setLastViolation(null);
    setAutoSubmitted(false);
    setScreenshotCount(0);
  }, []);

  return {
    strikes,
    lastViolation,
    autoSubmitted,
    isFullscreen,
    isScreenShared,
    screenshotCount,
    requestFullscreenAgain,
    reset,
  };
}
