import React, { useEffect, useRef, useState } from 'react';
import CURRENT_PLATFORM_VERSION, { fetchDeployedPlatformVersion } from '../platformVersion';

const isDifferentVersion = (latestVersion, currentVersion) =>
  Boolean(latestVersion && latestVersion.toUpperCase() !== currentVersion.toUpperCase());

const PlatformUpdateMonitor = () => {
  const [latestVersion, setLatestVersion] = useState('');
  const [serviceWorkerUpdateAvailable, setServiceWorkerUpdateAvailable] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const registrationRef = useRef(null);
  const refreshPendingRef = useRef(false);

  useEffect(() => {
    let active = true;
    let trackedRegistration = null;
    let updateFoundHandler = null;
    let trackedWorker = null;
    let workerStateHandler = null;

    const checkVersion = async () => {
      try {
        const version = await fetchDeployedPlatformVersion();
        if (active) setLatestVersion(version);
      } catch (error) {
        if (active) console.warn('Unable to check for platform updates.', error);
      }
    };

    const observeRegistration = registration => {
      if (!active || trackedRegistration === registration) return;
      trackedRegistration = registration;
      registrationRef.current = registration;

      const inspectWaitingWorker = () => {
        if (active) {
          setServiceWorkerUpdateAvailable(Boolean(
            registration.waiting && navigator.serviceWorker.controller
          ));
        }
      };

      updateFoundHandler = () => {
        trackedWorker = registration.installing;
        if (!trackedWorker) return;
        workerStateHandler = () => {
          if (trackedWorker.state === 'installed') inspectWaitingWorker();
        };
        trackedWorker.addEventListener('statechange', workerStateHandler);
      };

      registration.addEventListener('updatefound', updateFoundHandler);
      inspectWaitingWorker();
      registration.update().catch(error => {
        if (active) console.warn('Unable to check the service worker for updates.', error);
      });
    };

    const handleControllerChange = () => {
      if (refreshPendingRef.current) window.location.reload();
    };

    checkVersion();
    const versionInterval = window.setInterval(checkVersion, 60 * 1000);
    const serviceWorkerInterval = window.setInterval(async () => {
      if (!('serviceWorker' in navigator)) return;
      try {
        const registration = await navigator.serviceWorker.getRegistration();
        if (registration) {
          observeRegistration(registration);
          await registration.update();
        }
      } catch (error) {
        if (active) console.warn('Unable to check the service worker for updates.', error);
      }
    }, 5 * 60 * 1000);

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
      navigator.serviceWorker.ready
        .then(observeRegistration)
        .catch(error => {
          if (active) console.warn('Unable to monitor service worker updates.', error);
        });
    }

    return () => {
      active = false;
      window.clearInterval(versionInterval);
      window.clearInterval(serviceWorkerInterval);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      }
      if (trackedRegistration && updateFoundHandler) {
        trackedRegistration.removeEventListener('updatefound', updateFoundHandler);
      }
      if (trackedWorker && workerStateHandler) {
        trackedWorker.removeEventListener('statechange', workerStateHandler);
      }
    };
  }, []);

  const updateAvailable = isDifferentVersion(latestVersion, CURRENT_PLATFORM_VERSION) || serviceWorkerUpdateAvailable;
  if (!updateAvailable) return null;

  const refreshPlatform = async () => {
    setRefreshing(true);
    refreshPendingRef.current = true;

    try {
      const registration = registrationRef.current ||
        (('serviceWorker' in navigator) ? await navigator.serviceWorker.getRegistration() : null);
      if (registration?.waiting) {
        registration.waiting.postMessage({ type: 'SKIP_WAITING' });
        window.setTimeout(() => window.location.reload(), 10000);
        return;
      }
    } catch (error) {
      console.warn('Unable to activate the platform update; reloading the latest version.', error);
    }

    window.location.reload();
  };

  return (
    <div
      className="fixed inset-0 flex items-center justify-center bg-slate-950/60 p-4"
      style={{ zIndex: 10000 }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="platform-update-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
        <p className="text-xs font-bold uppercase tracking-widest text-blue-700">Platform update</p>
        <h2 id="platform-update-title" className="mt-2 text-xl font-bold text-slate-900">
          A newer version is available
        </h2>
        <p className="mt-2 text-sm leading-6 text-slate-600">
          Refresh to load the latest version. Your sign-in will not be cleared.
          {latestVersion && ` Current version: ${CURRENT_PLATFORM_VERSION}. Latest version: ${latestVersion}.`}
        </p>
        <button
          type="button"
          onClick={refreshPlatform}
          disabled={refreshing}
          className="mt-5 w-full rounded-xl bg-blue-700 px-4 py-3 font-semibold text-white transition hover:bg-blue-800 disabled:cursor-wait disabled:opacity-70"
        >
          {refreshing ? 'Updating…' : 'Refresh for update'}
        </button>
      </div>
    </div>
  );
};

export default PlatformUpdateMonitor;
