import { useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';
import { AuthFrame } from '../components/AuthFrame';
import { useToast } from '../components/ui/Toast';
import { loginRequest } from '../api/authApi';
import { useAuthStore } from '../store/useAuthStore';
import { validateIdentifier } from '../lib/validation';

export function LoginPage() {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [loading, setLoading] = useState(false);

  const navigate = useNavigate();
  const location = useLocation();
  const { addToast } = useToast();
  const setAuth = useAuthStore((state) => state.setAuth);

  const from = location.state?.from?.pathname || '/';

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setServerError('');
    const invalid = { identifier: validateIdentifier(identifier), password: !password ? 'Password is required' : null };
    setErrors(invalid);
    if (invalid.identifier || invalid.password) return;
    setLoading(true);

    try {
      const { data: { user, accessToken } } = await loginRequest({ identifier, password, rememberMe });
      setAuth(user, accessToken);
      addToast({ message: `Welcome back, ${user.displayName || user.username}!`, type: 'success' });
      navigate(from, { replace: true });
    } catch (err) {
      setServerError(err.message || 'Couldn’t sign in. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthFrame title="Welcome back" description="Sign in to pick up your conversations." foot={<>New to Virexo? <Link to="/register">Create an account</Link></>}>
      {serverError && <p className="va-error" role="alert">{serverError}</p>}
      <form onSubmit={handleSubmit} className="va-form">
        <Input label="Username or email" name="username" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false}
          value={identifier} onChange={e => { setIdentifier(e.target.value); setErrors(previous => ({ ...previous, identifier:null })); }}
          error={errors.identifier} required />
        <Input label="Password" name="password" type="password" autoComplete="current-password"
          value={password} onChange={e => { setPassword(e.target.value); setErrors(previous => ({ ...previous, password:null })); }}
          error={errors.password} required />
        <div className="va-options">
          <label><input type="checkbox" checked={rememberMe} onChange={e => setRememberMe(e.target.checked)} /> Keep me signed in</label>
          <Link to="/forgot-password">Forgot password?</Link>
        </div>
        <Button type="submit" fullWidth size="lg" isLoading={loading} className="va-submit">Sign in</Button>
      </form>
    </AuthFrame>
  );
}
