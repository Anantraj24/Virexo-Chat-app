import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { queryClient } from './api/queryClient';
import { ToastProvider } from './components/ui/Toast';
import { ErrorBoundary } from './components/ErrorBoundary';
import { usePreferencesStore, applyThemeToDocument } from './store/usePreferencesStore';
import { useAuthStore } from './store/useAuthStore';
import { refreshRequest, getMeRequest } from './api/authApi';
import { shouldWaitForAuthRecovery } from './lib/authRecovery';

const AppLayout = lazy(() => import('./layouts/AppLayout').then(module => ({ default: module.AppLayout })));
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard'));
const HomePage = lazy(() => import('./pages/HomePage').then(module => ({ default: module.HomePage })));
const ChannelPage = lazy(() => import('./pages/ChannelPage').then(module => ({ default: module.ChannelPage })));
const DirectMessagePage = lazy(() => import('./pages/DirectMessagePage').then(module => ({ default: module.DirectMessagePage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then(module => ({ default: module.SettingsPage })));
const ConversationListPage = lazy(() => import('./pages/ConversationListPage').then(module => ({ default: module.ConversationListPage })));

const EditorialHero = lazy(() => import('./components/landing/EditorialHero').then(module => ({ default: module.EditorialHero })));

const LoginPage = lazy(() => import('./pages/LoginPage').then(module => ({ default: module.LoginPage })));
const RegisterPage = lazy(() => import('./pages/RegisterPage').then(module => ({ default: module.RegisterPage })));
const VerifyEmailPage = lazy(() => import('./pages/VerifyEmailPage').then(module => ({ default: module.VerifyEmailPage })));
const ForgotPasswordPage = lazy(() => import('./pages/ForgotPasswordPage').then(module => ({ default: module.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage').then(module => ({ default: module.ResetPasswordPage })));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage').then(module => ({ default: module.NotFoundPage })));

import { ProtectedRoute } from './components/ProtectedRoute';
import { GuestRoute } from './components/GuestRoute';

import { PublicLayout } from './layouts/PublicLayout';
import { Spinner } from './components/ui/Spinner';

let restoringSession;

function restoreSession() {
  if (!restoringSession) {
    restoringSession = (async () => {
      const refresh = await refreshRequest();
      const token = refresh.data.accessToken;
      const profile = await getMeRequest(token);
      return { user: profile.data.user, token };
    })().finally(() => { restoringSession = undefined; });
  }
  return restoringSession;
}

export function AuthInitializer({ children }) {
  const { setAuth, clearAuth, setInitializing, isAuthenticated } = useAuthStore();
  const [waiting, setWaiting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((number) => number + 1), []);

  useEffect(() => {
    let active = true;

    async function initialize() {
      if (useAuthStore.getState().isAuthenticated) return;
      if (navigator.onLine === false) {
        setWaiting(true);
        return;
      }
      setInitializing(true);
      try {
        const { user, token } = await restoreSession();
        if (active && !useAuthStore.getState().isAuthenticated) {
          setAuth(user, token);
          setWaiting(false);
        }
      } catch (error) {
        if (active && !useAuthStore.getState().isAuthenticated) {
          if (shouldWaitForAuthRecovery(error, navigator.onLine)) setWaiting(true);
          else {
            setWaiting(false);
            clearAuth();
          }
        }
      } finally {
        if (active) setInitializing(false);
      }
    }

    window.addEventListener('online', retry);
    void initialize();
    return () => {
      active = false;
      window.removeEventListener('online', retry);
    };
  }, [attempt, clearAuth, retry, setAuth, setInitializing]);

  if (waiting && !isAuthenticated) {
    return (
      <main className="grid min-h-[100dvh] place-items-center px-6">
        <section className="max-w-sm space-y-4 text-center" aria-labelledby="workspace-reconnect">
          <h1 id="workspace-reconnect" className="text-2xl font-semibold">Can’t reach Virexo</h1>
          <p role="status">Your conversations stay locked until your connection and sign-in can be checked.</p>
          <button type="button" onClick={retry} className="min-h-11 rounded-lg border px-4 font-medium">Try again</button>
        </section>
      </main>
    );
  }

  return children;
}

export default function App() {
  const { theme } = usePreferencesStore();

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <AuthInitializer>
            <BrowserRouter>
              <Suspense fallback={<div className="flex h-screen items-center justify-center bg-black"><Spinner size="lg" /></div>}>
                <Routes>
                  {/* Main Application Workspace Layout (Protected) */}
                  <Route
                    path="/"
                    element={
                      <ProtectedRoute>
                        <AppLayout />
                      </ProtectedRoute>
                    }
                  >
                    <Route index element={<HomePage />} />
                    <Route path="conversations" element={<ConversationListPage />} />
                    <Route path="channels/:id" element={<ChannelPage />} />
                    <Route path="dms/:id" element={<DirectMessagePage />} />
                    <Route path="settings" element={<SettingsPage />} />
                    <Route path="admin" element={<AdminDashboard />} />
                  </Route>

                  {/* Public Authentication & Landing Layout */}
                  <Route element={<PublicLayout />}>
                    <Route path="landing" element={<EditorialHero />} />
                    <Route path="welcome" element={<EditorialHero />} />
                    <Route
                      path="login"
                      element={
                        <GuestRoute>
                          <LoginPage />
                        </GuestRoute>
                      }
                    />
                    <Route
                      path="register"
                      element={
                        <GuestRoute>
                          <RegisterPage />
                        </GuestRoute>
                      }
                    />
                    <Route path="verify-email" element={<VerifyEmailPage />} />
                    <Route path="forgot-password" element={<ForgotPasswordPage />} />
                    <Route path="reset-password" element={<ResetPasswordPage />} />
                  </Route>

                  {/* 404 Fallback */}
                  <Route path="*" element={<NotFoundPage />} />
                </Routes>
              </Suspense>
            </BrowserRouter>
          </AuthInitializer>
        </ToastProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
