import { useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';
import { Lock, CheckCircle2, AlertTriangle, ArrowLeft } from 'lucide-react';
import { resetPasswordRequest } from '../api/authApi';
import { validatePassword, validatePasswordMatch } from '../lib/validation';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token');

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  if (!token) {
    return (
      <div className="flex-1 flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-zinc-900/80 border border-zinc-800 rounded-2xl p-6 sm:p-8 backdrop-blur-xl shadow-2xl text-center space-y-4">
          <div className="w-12 h-12 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-bold text-white tracking-tight">Invalid Link</h2>
          <p className="text-xs text-zinc-400">Password reset token is missing from the link.</p>
          <div className="pt-2">
            <Link to="/forgot-password" className="inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-zinc-800 px-4 py-2 text-sm text-white focus-visible:ring-2 focus-visible:ring-indigo-300">
              Request New Link
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setServerError('');

    const passwordErr = validatePassword(password);
    const matchErr = validatePasswordMatch(password, confirmPassword);

    if (passwordErr || matchErr) {
      setErrors({
        password: passwordErr,
        confirmPassword: matchErr,
      });
      return;
    }

    setErrors({});
    setLoading(true);

    try {
      await resetPasswordRequest({ token, password });
      setSuccess(true);
    } catch (err) {
      setServerError(err.message || 'Reset password failed or token has expired.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex-1 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-zinc-900/80 border border-zinc-800 rounded-2xl p-6 sm:p-8 backdrop-blur-xl shadow-2xl space-y-6">
        <div className="text-center">
          <h2 className="text-xl font-bold text-white tracking-tight">Reset Password</h2>
          <p className="text-xs text-zinc-400 mt-1">Enter your new password below</p>
        </div>

        {serverError && (
          <div role="alert" className="p-3.5 rounded-xl border border-red-800/60 bg-red-950/80 text-red-200 text-xs font-medium">
            {serverError}
          </div>
        )}

        {success ? (
          <div className="space-y-4 text-center py-2">
            <div className="w-12 h-12 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400 mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-white">Password Reset Complete</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Your password has been updated. Sign in again with your new password.
            </p>
            <div className="pt-2">
              <Link to="/login" className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white focus-visible:ring-2 focus-visible:ring-indigo-300">
                <ArrowLeft className="w-4 h-4" /> Sign In with New Password
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              label="New Password"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              leftIcon={<Lock className="w-4 h-4" />}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (errors.password) setErrors((prev) => ({ ...prev, password: null }));
              }}
              error={errors.password}
              helperText="At least 8 characters and 1 number"
              required
            />

            <Input
              label="Confirm New Password"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              leftIcon={<Lock className="w-4 h-4" />}
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (errors.confirmPassword) setErrors((prev) => ({ ...prev, confirmPassword: null }));
              }}
              error={errors.confirmPassword}
              required
            />

            <Button type="submit" variant="primary" fullWidth size="lg" isLoading={loading}>
              Reset Password
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
