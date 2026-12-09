import './auth-frame.css';

export function AuthFrame({ title, description, children, foot }) {
  return (
    <div className="va-screen">
      <section className="va-panel" aria-labelledby="auth-title">
        <h1 id="auth-title">{title}</h1>
        {description && <p className="va-description">{description}</p>}
        {children}
        {foot && <div className="va-foot">{foot}</div>}
      </section>
    </div>
  );
}
