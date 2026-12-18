// frontend/src/pages/Legal/LegalPage.tsx
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PageMeta } from "../../components/features/app/page-meta";
import "./LegalPage.css";

/** #105: SEO texts in `seo.<key>` (es.json) and canonical path of each page. */
const SEO_PATHS = {
  privacy: "/privacidad",
  terms: "/terminos",
  contact: "/contacto",
  accessibility: "/accesibilidad",
} as const;

interface LegalPageProps {
  title: string;
  updatedDate: string;
  seo: keyof typeof SEO_PATHS;
  children: React.ReactNode;
}

export default function LegalPage({ title, updatedDate, seo, children }: LegalPageProps) {
  const navigate = useNavigate();
  const { t } = useTranslation();

  return (
    <div className="legal">
      <PageMeta
        title={t(`seo.${seo}.title`)}
        description={t(`seo.${seo}.description`)}
        path={SEO_PATHS[seo]}
      />
      <nav className="legal__nav">
        <button className="legal__back-btn" onClick={() => navigate("/")}>
          ← Volver al inicio
        </button>
        <span className="legal__brand">Salvida</span>
      </nav>
      <div className="legal__content">
        <h1 className="legal__title">{title}</h1>
        <p className="legal__updated">Última actualización: {updatedDate}</p>
        {children}
      </div>
    </div>
  );
}
