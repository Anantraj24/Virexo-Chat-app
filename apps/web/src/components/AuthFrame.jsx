import { MessageCircleMore, Users, Paperclip, Zap } from 'lucide-react';
import './auth-frame.css';

export function AuthFrame({ title, description, children, foot }) {
  return (
    <div className="va-screen">
      <aside className="va-intro" aria-label="About Virexo">
        <div className="va-brand"><MessageCircleMore size={23} aria-hidden="true" /> Virexo</div>
        <p className="va-kicker">YOUR PEOPLE, ONE PLACE</p>
        <p className="va-headline">Good conversations<br />start here.</p>
        <p className="va-blurb">Make room for the important chats, and the quick ones in between.</p>
        <ul className="va-features">
          <li><Zap aria-hidden="true" size={18} /> Live messaging</li>
          <li><Users aria-hidden="true" size={18} /> Direct and group chats</li>
          <li><Paperclip aria-hidden="true" size={18} /> Share files in the conversation</li>
        </ul>
        <div className="va-response-mark" aria-hidden="true"><i /><i /><i /></div>
      </aside>
      <section className="va-panel" aria-labelledby="auth-title">
        <div className="va-brand va-mobile-brand"><MessageCircleMore size={23} aria-hidden="true" /> Virexo</div>
        <h1 id="auth-title">{title}</h1>
        <p className="va-description">{description}</p>
        {children}
        <div className="va-foot">{foot}</div>
      </section>
    </div>
  );
}
