'use client';

import { useState, useRef } from 'react';
import { useRouter } from 'next/navigation';
import * as tus from 'tus-js-client';
import { generateId } from '@/lib/generateId';
import { buildMemoryPath } from '@/lib/memoryPaths';
import { trackEvent } from '@/lib/analytics';
import { getPrivateMediaBucket } from '@/lib/privateMediaBucket';
import {
  MAX_MEDIA_FILES,
  MEMORY_MESSAGE_MAX,
  MEMORY_PASSWORD_MAX,
  MEMORY_TITLE_MAX,
  validateMemoryMediaFiles,
} from '@/lib/validation';

const STORAGE_KEY = 'dear-tomorrow-memories';
const NAV_BUTTON_CLASS =
  'px-4 py-2 rounded-full bg-[#f7c7b6] border border-[#e7b6a4] shadow text-[#4a3c31] hover:bg-[#f4bba8]';

type UploadTarget = {
  fileName: string;
  contentType: string;
  signedUrl: string;
  path: string;
  token: string;
};

function isVideoFile(file: File) {
  return file.type.trim().toLowerCase().startsWith('video/');
}

function getFileSizeLimitMessage(file: File) {
  return isVideoFile(file)
    ? 'This video is too large. Please choose a video that is 200 MB or smaller.'
    : 'This image is too large. Please choose an image that is 25 MB or smaller.';
}

function getResumableUploadEndpoint() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) {
    throw new Error('Missing Supabase URL.');
  }

  const endpoint = new URL(supabaseUrl);
  endpoint.hostname = endpoint.hostname.replace('.supabase.co', '.storage.supabase.co');
  endpoint.pathname = '/storage/v1/upload/resumable';
  endpoint.search = '';
  return endpoint.toString();
}

function getTusErrorStatus(error: unknown) {
  if (error instanceof tus.DetailedError) {
    return error.originalResponse?.getStatus() ?? 0;
  }

  return 0;
}

function logTusFailure(phase: string, error: unknown) {
  const detailedError = error instanceof tus.DetailedError ? error : null;
  const response = detailedError?.originalResponse;
  const request = detailedError?.originalRequest;
  let requestHost: string | null = null;

  try {
    requestHost = request ? new URL(request.getURL()).host : null;
  } catch {
    requestHost = null;
  }

  console.error('[memory-video-upload] TUS upload failed', {
    phase,
    message: error instanceof Error ? error.message : 'Unknown TUS upload error',
    status: response?.getStatus() ?? null,
    responseBody: response?.getBody().slice(0, 1000) ?? null,
    requestMethod: request?.getMethod() ?? null,
    requestHost,
  });
}

function uploadVideoWithTus(file: File, target: UploadTarget) {
  const storageBucket = getPrivateMediaBucket();

  return new Promise<void>((resolve, reject) => {
    let phase = 'create';
    const upload = new tus.Upload(file, {
      endpoint: getResumableUploadEndpoint(),
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: {
        'x-signature': target.token,
      },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      chunkSize: 6 * 1024 * 1024,
      metadata: {
        bucketName: storageBucket,
        objectName: target.path,
        contentType: target.contentType,
      },
      onBeforeRequest: (request) => {
        phase =
          request.getMethod() === 'POST'
            ? 'create'
            : request.getMethod() === 'PATCH'
              ? 'chunk'
              : request.getMethod() === 'HEAD'
                ? 'resume'
                : request.getMethod().toLowerCase();
      },
      onAfterResponse: (_request, response) => {
        if (response.getStatus() >= 400) {
          console.error('[memory-video-upload] TUS response error', {
            phase,
            status: response.getStatus(),
            responseBody: response.getBody().slice(0, 1000),
          });
        }
      },
      onError: (error) => {
        logTusFailure(phase, error);
        reject(error);
      },
      onSuccess: () => {
        console.info('[memory-video-upload] TUS upload completed', {
          phase: 'completion',
          bytesUploaded: file.size,
        });
        resolve();
      },
    });

    void upload.findPreviousUploads().then((previousUploads) => {
      const matchingPreviousUpload = previousUploads.find(
        (previousUpload) =>
          previousUpload.metadata.bucketName === storageBucket &&
          previousUpload.metadata.objectName === target.path
      );

      if (matchingPreviousUpload) {
        upload.resumeFromPreviousUpload(matchingPreviousUpload);
      }
      upload.start();
    }, (error) => {
      logTusFailure('resume lookup', error);
      reject(error);
    });
  });
}

function isStorageFileSizeError(status: number, message: string) {
  return (
    status === 413 ||
    /file size|size limit|too large|payload too large/i.test(message)
  );
}

export default function CreateMemoryPage() {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [unlockDate, setUnlockDate] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [createdMemoryPath, setCreatedMemoryPath] = useState<string | null>(null);
  const [selectedFileNames, setSelectedFileNames] = useState<string[]>([]);
  const [submissionWarning, setSubmissionWarning] = useState<string | null>(null);
  const [isUnlockDateHelpOpen, setIsUnlockDateHelpOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const hasTrackedStart = useRef(false);

  const trackMemoryStarted = () => {
    if (hasTrackedStart.current) return;
    hasTrackedStart.current = true;
    trackEvent('memory_started', { creation_type: 'memory' });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    trackMemoryStarted();
    setLoading(true);
    let saved = false;
    let errorCategory: 'auth_required' | 'validation' | 'upload' | 'save' = 'auth_required';

    try {
      const { getSupabaseClient } = await import('@/lib/supabaseClient');
      const supabase = getSupabaseClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!user || !session) {
        throw new Error('Please log in before creating a memory.');
      }

      errorCategory = 'validation';
      const memoryId = generateId();
      const selectedFiles = fileInputRef.current?.files ? Array.from(fileInputRef.current.files) : [];
      const payload = {
        title: title.trim(),
        message: message.trim(),
        unlockDate: unlockDate.trim(),
        password: password.trim(),
      };

      if (!payload.title || !payload.message || !payload.unlockDate) {
        throw new Error('Title, message, and unlock date are required');
      }

      if (payload.title.length > MEMORY_TITLE_MAX) {
        throw new Error(`Title must be ${MEMORY_TITLE_MAX} characters or less.`);
      }

      if (payload.message.length > MEMORY_MESSAGE_MAX) {
        throw new Error(`Message must be ${MEMORY_MESSAGE_MAX} characters or less.`);
      }

      if (payload.password.length > MEMORY_PASSWORD_MAX) {
        throw new Error(`Password must be ${MEMORY_PASSWORD_MAX} characters or less.`);
      }

      const mediaValidationError = validateMemoryMediaFiles(
        selectedFiles.map((file) => ({
          name: file.name,
          type: file.type,
          size: file.size,
        }))
      );
      if (mediaValidationError) {
        throw new Error(mediaValidationError);
      }

      errorCategory = 'upload';
      let uploadedMediaUrls: string[] = [];
      const failedUploads: string[] = [];
      let storageSizeLimitMessage: string | null = null;

      if (selectedFiles.length > 0) {
        const uploadTargetResponse = await fetch('/api/shared-memories/upload-targets', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            id: memoryId,
            files: selectedFiles.map((file) => ({
              name: file.name,
              type: file.type,
              size: file.size,
            })),
          }),
        });

        const uploadTargetPayload = (await uploadTargetResponse.json()) as {
          error?: string;
          uploads?: UploadTarget[];
        };

        if (!uploadTargetResponse.ok) {
          throw new Error(uploadTargetPayload.error ?? 'Failed to prepare uploads');
        }

        const uploadTargets = Array.isArray(uploadTargetPayload.uploads)
          ? uploadTargetPayload.uploads
          : [];

        if (uploadTargets.length !== selectedFiles.length) {
          throw new Error('Could not prepare every attachment for upload.');
        }

        const uploadResults = await Promise.all(
          selectedFiles.map(async (file, index) => {
            const target = uploadTargets[index];

            if (isVideoFile(file)) {
              try {
                await uploadVideoWithTus(file, target);
                return {
                  ok: true as const,
                  fileName: file.name,
                  path: target.path,
                };
              } catch (error) {
                return {
                  ok: false as const,
                  fileName: file.name,
                  file,
                  status: getTusErrorStatus(error),
                  error: error instanceof Error ? error.message : 'Upload failed',
                };
              }
            }

            const uploadResponse = await fetch(target.signedUrl, {
              method: 'PUT',
              headers: {
                'Content-Type': file.type || 'application/octet-stream',
              },
              body: file,
            });

            if (!uploadResponse.ok) {
              const errorText = await uploadResponse.text();
              return {
                ok: false as const,
                fileName: file.name,
                file,
                status: uploadResponse.status,
                error: errorText || 'Upload failed',
              };
            }

            return {
              ok: true as const,
              fileName: file.name,
              path: target.path,
            };
          })
        );

        uploadedMediaUrls = uploadResults
          .filter((result): result is { ok: true; fileName: string; path: string } => result.ok)
          .map((result) => result.path);

        failedUploads.push(
          ...uploadResults
            .filter(
              (result): result is { ok: false; fileName: string; file: File; status: number; error: string } =>
                !result.ok
            )
            .map((result) => result.fileName)
        );

        const storageSizeLimitFailure = uploadResults.find(
          (result) => !result.ok && isStorageFileSizeError(result.status, result.error)
        );

        if (storageSizeLimitFailure && !storageSizeLimitFailure.ok) {
          storageSizeLimitMessage = getFileSizeLimitMessage(storageSizeLimitFailure.file);
          alert(storageSizeLimitMessage);
        }
      }

      errorCategory = 'save';
      const createResponse = await fetch('/api/shared-memories', {
        method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({
            id: memoryId,
            title: payload.title,
            message: payload.message,
            unlockDate: payload.unlockDate,
            password: payload.password,
            mediaUrls: uploadedMediaUrls,
          }),
        });

      const responseText = await createResponse.text();
      let createPayload: {
        error?: string;
        memory?: {
          id?: string;
          created_at?: string;
          media_url?: string | null;
          media_urls?: string[];
        } | null;
      } | null = null;

      if (responseText) {
        try {
          createPayload = JSON.parse(responseText) as {
            error?: string;
            memory?: {
              id?: string;
              created_at?: string;
              media_url?: string | null;
              media_urls?: string[];
            } | null;
          };
        } catch {
          createPayload = null;
        }
      }

      if (!createResponse.ok) {
        if (createResponse.status === 400) errorCategory = 'validation';
        if (createResponse.status === 401 || createResponse.status === 403) errorCategory = 'auth_required';
        throw new Error(createPayload?.error ?? 'Failed to create memory');
      }

      const insertedMemory = createPayload?.memory;

      if (!insertedMemory || typeof insertedMemory !== 'object') {
        throw new Error(
          'Memory creation did not return a saved record. Please try again.'
        );
      }

      saved = true;
      trackEvent('memory_created', {
        creation_type: 'memory',
        has_media: uploadedMediaUrls.length > 0,
        has_password: Boolean(payload.password),
      });

      const existingMemories = window.localStorage.getItem(STORAGE_KEY);
      const parsedMemories = existingMemories ? JSON.parse(existingMemories) : [];
      const createdAt =
        typeof insertedMemory?.created_at === 'string'
          ? insertedMemory.created_at
          : new Date().toISOString();

      const memoryRecord = {
        id: memoryId,
        title: payload.title,
        message: payload.message,
        unlockDate: payload.unlockDate,
        imageName: selectedFiles[0]?.name ?? null,
        imageDataUrl: selectedFiles[0]?.type?.startsWith('image/')
          ? insertedMemory.media_url ?? null
          : null,
        mediaUrl: insertedMemory.media_url ?? null,
        mediaUrls: Array.isArray(insertedMemory.media_urls) ? insertedMemory.media_urls : [],
        createdAt,
      };

      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify([memoryRecord, ...parsedMemories])
      );

      setTitle('');
      setMessage('');
      setUnlockDate('');
      setPassword('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setSelectedFileNames([]);
      setSubmissionWarning(
        storageSizeLimitMessage
          ? storageSizeLimitMessage
          : failedUploads.length > 0
          ? `Created the memory, but ${failedUploads.length} attachment${failedUploads.length === 1 ? '' : 's'} could not be uploaded.`
          : null
      );
      setCreatedMemoryPath(buildMemoryPath(memoryId));
      setSubmitted(true);
    } catch (error) {
      if (!saved) trackEvent('memory_creation_failed', { creation_type: 'memory', error_category: errorCategory });
      console.error('Create memory error:', error);
      const message =
        error instanceof Error ? error.message : 'Error creating memory';
      alert(message);
    } finally {
      setLoading(false);
    }
  };

  const handleFileClick = () => fileInputRef.current?.click();

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];

    const mediaValidationError = validateMemoryMediaFiles(
      files.map((file) => ({
        name: file.name,
        type: file.type,
        size: file.size,
      }))
    );

    if (mediaValidationError) {
      e.target.value = '';
      setSelectedFileNames([]);
      alert(mediaValidationError);
      return;
    }

    setSelectedFileNames(files.map((file) => file.name));
  };

  if (submitted) {
    return (
      <div className="min-h-screen bg-[#F5F0E6] flex flex-col items-center justify-center p-6">
        <div className="w-full max-w-3xl bg-gray-100 rounded-3xl p-10 space-y-6 shadow text-center">
          <span className="text-sm font-semibold text-gray-500">CREATE MEMORY</span>
          <h1 className="text-4xl font-bold leading-tight">Memory Submitted!</h1>
          <p className="text-gray-600">
            Choose where you want to go next.
          </p>
          {submissionWarning ? (
            <p className="rounded-2xl bg-[#fff4dc] px-4 py-3 text-sm text-[#6c5630]">
              {submissionWarning}
            </p>
          ) : null}
          <div className="flex flex-col gap-3 sm:flex-row sm:justify-center">
            <button
              type="button"
              onClick={() => router.push('/')}
              className={NAV_BUTTON_CLASS}
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => router.push('/timeline')}
              className={NAV_BUTTON_CLASS}
            >
              Timeline
            </button>
            <button
              type="button"
              onClick={() => {
                hasTrackedStart.current = false;
                setSubmitted(false);
                setCreatedMemoryPath(null);
                hasTrackedStart.current = false;
                router.push('/create/memory');
              }}
              className={NAV_BUTTON_CLASS}
            >
              Create Memory
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!createdMemoryPath) {
                  return;
                }

                await navigator.clipboard.writeText(
                  `${window.location.origin}${createdMemoryPath}`
                );
              }}
              className={NAV_BUTTON_CLASS}
            >
              Copy Shareable Link
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
  <div className="min-h-screen bg-[#F5F0E6] flex flex-col items-center px-6 pt-16 pb-10">
    
    {/* Header */}
    <div className="w-full max-w-2xl text-center space-y-4 mb-10">
      <span className="text-sm font-semibold text-gray-500 tracking-[0.16em]">
        CREATE MEMORY
      </span>

      <h1 className="text-4xl font-bold leading-tight text-[#4a3c31]">
        Start a memory for tomorrow.
      </h1>

      <p className="text-gray-600">
        Fill in the details below to create a memory you can revisit later.
        Add photos, videos, and a message to keep it special.
      </p>
    </div>

    {/* Form Card */}
    <div className="w-full max-w-2xl bg-gray-100 rounded-3xl p-8 sm:p-10 space-y-6 shadow-md">
      <form onSubmit={handleSubmit} onFocus={trackMemoryStarted} className="space-y-6">

        {/* TITLE */}
        <div>
          <label className="block mb-2 font-medium text-gray-700">TITLE</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={MEMORY_TITLE_MAX}
            className="w-full p-4 rounded-2xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-gray-400"
          />
        </div>

        {/* MESSAGE */}
        <div>
          <label className="block mb-2 font-medium text-gray-700">MESSAGE</label>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={MEMORY_MESSAGE_MAX}
            className="w-full p-4 rounded-2xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-gray-400 h-32"
          />
        </div>

        {/* MEDIA */}
        <div>
          <label className="block mb-2 font-medium text-gray-700">
            PHOTOS OR VIDEOS
          </label>

          <button
            type="button"
            className="w-full border-2 border-dashed border-gray-300 rounded-2xl p-8 flex flex-col items-center justify-center cursor-pointer hover:border-gray-400 transition focus:outline-none focus:ring-2 focus:ring-gray-400"
            onClick={handleFileClick}
          >
            <p className="text-gray-500">Upload photos or videos</p>
          </button>

          <input
            type="file"
            multiple
            accept="image/*,video/*"
            ref={fileInputRef}
            onChange={handleFileChange}
            className="hidden"
          />

          {selectedFileNames.length > 0 && (
            <div className="mt-3 space-y-2">
              {selectedFileNames.map((fileName) => (
                <p key={fileName} className="text-sm text-gray-600 break-all">
                  {fileName}
                </p>
              ))}
            </div>
          )}
          <p className="mt-2 max-sm:max-w-[calc(100vw-4rem)] text-xs text-gray-500">
            Up to {MAX_MEDIA_FILES} files • Images up to 25 MB each • Videos up to 200 MB • 200 MB total
          </p>
        </div>

        {/* UNLOCK DATE */}
        <div>
          <div className="mb-2 flex items-center gap-2">
            <label htmlFor="unlock-date" className="font-medium text-gray-700">
              UNLOCK DATE
            </label>
            <span className="group relative inline-flex">
              <button
                type="button"
                aria-label="Unlock date help"
                aria-describedby="unlock-date-help"
                aria-expanded={isUnlockDateHelpOpen}
                onClick={() => {
                  if (window.matchMedia('(max-width: 639px)').matches) {
                    setIsUnlockDateHelpOpen((isOpen) => !isOpen);
                  }
                }}
                className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-[#e7b6a4] bg-[#fffaf2] text-xs font-bold text-[#4a3c31] shadow-sm focus:outline-none focus:ring-2 focus:ring-[#d79a87] focus:ring-offset-2"
              >
                i
              </button>
              <span
                id="unlock-date-help"
                role="tooltip"
                className={`pointer-events-none absolute left-1/2 top-8 z-10 w-64 -translate-x-1/2 rounded-2xl border border-[#eadfce] bg-[#fffaf2] px-4 py-3 text-sm font-normal leading-6 text-[#5f5147] opacity-0 shadow-lg transition group-hover:opacity-100 group-focus-within:opacity-100 sm:left-0 sm:translate-x-0 ${isUnlockDateHelpOpen ? 'max-sm:opacity-100' : ''}`}
              >
                Choose the future date when this memory becomes available to open.
              </span>
            </span>
          </div>
          <input
            id="unlock-date"
            type="date"
            value={unlockDate}
            onChange={(e) => setUnlockDate(e.target.value)}
            className="w-full max-sm:min-w-0 p-4 rounded-2xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-gray-400"
          />
        </div>

        {/* PASSWORD */}
        <div>
          <label className="block mb-2 font-medium text-gray-700">
            PASSWORD (OPTIONAL)
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            maxLength={MEMORY_PASSWORD_MAX}
            className="w-full p-4 rounded-2xl border border-gray-300 focus:outline-none focus:ring-2 focus:ring-gray-400"
            placeholder="Protect this shared memory with a password"
          />
        </div>

        {/* SUBMIT */}
        <button
          type="submit"
          disabled={loading}
          className="mt-2 inline-flex min-h-14 w-full items-center justify-center rounded-full bg-[#f7c7b6] px-8 text-base font-semibold text-[#4a3c31] transition hover:bg-[#f4bba8] disabled:cursor-not-allowed disabled:opacity-70"
        >
          {loading ? 'Creating...' : 'Create Memory'}
        </button>
      </form>
    </div>
  </div>
);

}
