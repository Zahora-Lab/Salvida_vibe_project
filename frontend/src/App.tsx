import { lazy, Suspense } from 'react';
import { Navigate } from 'react-router-dom';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import { AppLoader } from './components/ui/app-loader';
import ProtectedRoute from './components/guards/protected-route/ProtectedRoute';
import RoleGuard from './components/guards/role-guard/RoleGuard';
import GuestRoute from './components/guards/guest-route/GuestRoute';
import InstallPrompt from './components/features/app/install-prompt/InstallPrompt';

// Public pages — loaded eagerly (small, needed immediately)
import Login from './pages/Login/Login';
import LandingPage from './pages/LandingPage/LandingPage';

// App pages — lazy loaded (heavy, only needed after auth)
const AppLayout    = lazy(() => import('./components/layout/app-layout/AppLayout'));
const Dashboard    = lazy(() => import('./pages/Dashboard/Dashboard'));
const Prms         = lazy(() => import('./pages/Prms/Prms'));
const PrmDetail    = lazy(() => import('./pages/PrmDetail/PrmDetail'));
const NewPrm       = lazy(() => import('./pages/NewPrm/NewPrm'));
const Settings     = lazy(() => import('./pages/Settings/Settings'));
const Notifications = lazy(() => import('./pages/Notifications/Notifications'));
const NewBooking   = lazy(() => import('./pages/NewBooking/NewBooking'));
const EditBooking  = lazy(() => import('./pages/EditBooking/EditBooking'));
const BookingDetail = lazy(() => import('./pages/BookingDetail/BookingDetail'));
const Addresses    = lazy(() => import('./pages/Addresses/Addresses'));
const Users        = lazy(() => import('./pages/Users/Users'));
const Pricing      = lazy(() => import('./pages/Pricing/Pricing'));
const Admin        = lazy(() => import('./pages/Admin/Admin'));
const SuperAdmin   = lazy(() => import('./pages/SuperAdmin/SuperAdmin'));

// Legal pages — lazy loaded
const PrivacyPolicy  = lazy(() => import('./pages/Legal/PrivacyPolicy'));
const Terms          = lazy(() => import('./pages/Legal/Terms'));
const Contact        = lazy(() => import('./pages/Legal/Contact'));
const Accessibility  = lazy(() => import('./pages/Legal/Accessibility'));

export default function App() {
  return (
    <BrowserRouter>
      <InstallPrompt />
      <Suspense fallback={<AppLoader />}>
        <Routes>
          {/* Public routes */}
          <Route path="/" element={<GuestRoute><LandingPage /></GuestRoute>} />
          <Route path="/login" element={<GuestRoute><Login /></GuestRoute>} />
          <Route path="/privacidad"    element={<PrivacyPolicy />} />
          <Route path="/terminos"      element={<Terms />} />
          <Route path="/contacto"      element={<Contact />} />
          <Route path="/accesibilidad" element={<Accessibility />} />

          {/* Protected app — all authenticated users */}
          <Route element={<ProtectedRoute />}>
            <Route path="/app" element={<AppLayout />}>
              <Route index element={<Navigate to="/app/bookings" replace />} />
              <Route path="bookings" element={<Dashboard />} />
              <Route path="bookings/new" element={<NewBooking />} />
              <Route path="bookings/:id" element={<BookingDetail />} />
              <Route path="bookings/:id/edit" element={<EditBooking />} />
              <Route path="prms" element={<Prms />} />
              <Route path="prms/new" element={<NewPrm />} />
              <Route path="prms/:id" element={<PrmDetail />} />
              <Route path="settings" element={<Settings />} />
              <Route path="notifications" element={<Notifications />} />

              {/* Admin-only routes */}
              <Route element={<RoleGuard allowed={['admin', 'superadmin']} />}>
                <Route path="addresses" element={<Addresses />} />
                <Route path="users" element={<Users />} />
                <Route path="pricing" element={<Pricing />} />
                <Route path="admin" element={<Admin />} />
              </Route>

              {/* Superadmin-only routes */}
              <Route element={<RoleGuard allowed={['superadmin']} />}>
                <Route path="superadmin" element={<SuperAdmin />} />
              </Route>
            </Route>
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
