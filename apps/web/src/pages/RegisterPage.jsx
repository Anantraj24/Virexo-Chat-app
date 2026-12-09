import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Input } from '../components/ui/Input';
import { Button } from '../components/ui/Button';
import { AuthFrame } from '../components/AuthFrame';
import { useToast } from '../components/ui/Toast';
import { signupRequest } from '../api/authApi';
import { useAuthStore } from '../store/useAuthStore';
import { validateUsername, validateEmail, validatePassword } from '../lib/validation';

export function RegisterPage() {
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();
  const { addToast } = useToast();
  const setAuth = useAuthStore((state) => state.setAuth);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setServerError('');
    const invalid = { username: validateUsername(username), email: validateEmail(email), password: validatePassword(password) };
    setErrors(invalid);
    if (Object.values(invalid).some(Boolean)) return;
    setLoading(true);
    try {
      const { data: { user, accessToken } } = await signupRequest({ username, email, password });
      setAuth(user, accessToken);
      addToast({ message: 'Account created. Verify your email from the inbox banner.', type: 'success' });
      navigate('/', { replace: true });
    } catch (err) {
      setServerError(Array.isArray(err.details)
        ? err.details.map(detail => detail.message).join(', ')
        : err.message || 'Couldn’t create your account. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const change = (field, update) => (event) => {
    update(event.target.value);
    setErrors(previous => ({ ...previous, [field]: null }));
  };

  return (
    <AuthFrame title="Create your account" description="Choose a username so people can find you." foot={<>Already have an account? <Link to="/login">Sign in</Link></>}>
      {serverError && <p className="va-error" role="alert">{serverError}</p>}
      <form onSubmit={handleSubmit} className="va-form">
        <Input label="Username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username}
          onChange={change('username',setUsername)} error={errors.username} helperText="3–30 letters, numbers or underscores." required />
        <Input label="Email address" type="email" name="email" autoComplete="email" value={email}
          onChange={change('email',setEmail)} error={errors.email} required />
        <Input label="Password" name="password" type="password" autoComplete="new-password" value={password}
          onChange={change('password',setPassword)} error={errors.password} helperText="At least 8 characters, including a number." required />
        <Button type="submit" fullWidth size="lg" isLoading={loading} className="va-submit">Create account</Button>
      </form>
    </AuthFrame>
  );
}
