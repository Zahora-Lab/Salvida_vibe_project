import { Link, useSearchParams } from "react-router-dom";
import { SalvidaLogo } from "@/assets/icons/SalvidaLogo";
import { useTranslation } from "react-i18next";
import AuthCard from "../../components/features/auth/auth-card/AuthCard";
import { PageMeta } from "../../components/features/app/page-meta";
import { IDLE_TIMEOUT_MINUTES } from "../../lib/idleTimer";
import "./Login.css";

export default function Login() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const showRegister = searchParams.get("register") === "true";
  // #110: set by useIdleLogout when the session is closed for inactivity.
  const sessionExpired = searchParams.get("expired") === "1";

  return (
    <div className="login">
      <PageMeta title={t("seo.login.title")} noindex />
      <div className="login__card">
        <div className="login__logo">
          <div className="login__logo-icon">
            <SalvidaLogo width={60} height={60} className="login__logo-img" />
          </div>
          <span className="login__logo-name">Salvida</span>
        </div>

        {!showRegister && (
          <>
            <h1 className="login__title">{t("login.title")}</h1>
            <p className="login__subtitle">{t("login.subtitle")}</p>
          </>
        )}

        {sessionExpired && !showRegister && (
          <p className="login__notice" role="status">
            {t("login.sessionExpired", { minutes: IDLE_TIMEOUT_MINUTES })}
          </p>
        )}

        <AuthCard showRegister={showRegister} />

        {!showRegister && (
          <p className="login__back">
            {t("login.noAccount")}{" "}
            <Link to="/login?register=true">{t("login.registerTab")}</Link>
          </p>
        )}
        <p className="login__back">
          <Link to="/">{t("login.backToHome")}</Link>
        </p>
      </div>
    </div>
  );
}
