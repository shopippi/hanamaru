import { useEffect, useState } from 'react';
import { api } from './api.js';

// 教室への連絡（電話・メール）。設定で入れたものだけを、「教室にご連絡ください」と案内する所に出す

interface School {
  phone: string;
  email: string;
}
let loaded: Promise<School | null> | null = null;

export function Contact() {
  const [school, setSchool] = useState<School | null>(null);
  useEffect(() => {
    loaded ??= api.get<School>('/contact').catch(() => ((loaded = null), null));
    let alive = true;
    void loaded.then((s) => alive && setSchool(s));
    return () => {
      alive = false;
    };
  }, []);
  if (!school || (!school.phone && !school.email)) return null;
  return (
    <p className="contact">
      {school.phone && (
        <a href={`tel:${school.phone.replace(/[^0-9+]/g, '')}`}>電話{'\u00a0'}<span className="nowrap num">{school.phone}</span></a>
      )}
      {school.email && <a href={`mailto:${school.email}`}>教室にメールする</a>}
    </p>
  );
}
