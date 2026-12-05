import { useEffect, useState } from 'react';
import { NavLink, Navigate, Outlet, Route, Routes, Link, useLocation } from 'react-router-dom';
import { Circle, DollarSign, Monitor, Globe, Newspaper, Wrench, Link as LinkIcon, Sun, Moon, Menu } from 'lucide-react';
import { NestedHexLogo, HandHeartIcon } from './components/icons';
import { LiveIndicator, LiveProvider } from './lib/live';
import { CategoryPage } from './pages/CategoryPage';
import { CustomPage } from './pages/CustomPage';
import { SourcesPage } from './pages/SourcesPage';
import { MethodologyPage } from './pages/MethodologyPage';

export const NAV = [
  { to: '/all', label: 'ALL', icon: <Circle size={18} /> },
  { to: '/financial', label: 'FINANCIAL', icon: <DollarSign size={18} /> },
  { to: '/tech', label: 'TECH', icon: <Monitor size={18} /> },
  { to: '/un', label: 'UN', icon: <Globe size={18} /> },
  { to: '/humanitarian', label: 'HUMANITARIAN', icon: <HandHeartIcon size={18} /> },
  { to: '/media', label: 'MEDIA', icon: <Newspaper size={18} /> },
  { to: '/custom', label: 'CUSTOM', icon: <Wrench size={18} /> },
  { to: '/sources', label: 'SOURCES', icon: <LinkIcon size={18} /> },
];

function Shell() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => (localStorage.getItem('theme') as 'light' | 'dark') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('theme', theme);
  }, [theme]);
  useEffect(() => setOpen(false), [loc.pathname]);
  return (
    <div className="app">
      <header className="header">
        <button className="menu-btn ghost" onClick={() => setOpen((o) => !o)} aria-label="Menu"><Menu size={18} /></button>
        <Link to="/all" className="wordmark"><NestedHexLogo size={28} /><span>polygon-netwatch</span></Link>
        <span className="grow" />
        <LiveIndicator />
        <button className="ghost" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Toggle dark mode" title="Toggle light/dark">
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </header>
      <nav className={`sidebar nav${open ? ' open' : ''}`} aria-label="Primary">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} className={({ isActive }) => (isActive ? 'active' : '')}>
            {n.icon}
            {n.label}
          </NavLink>
        ))}
        <hr />
        <NavLink to="/methodology" className={({ isActive }) => (isActive ? 'active' : '')} style={{ fontSize: 11 }}>methodology</NavLink>
      </nav>
      <main className="main">
        <Outlet />
      </main>
    </div>
  );
}

export default function App() {
  return (
    <LiveProvider>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<Navigate to="/all" replace />} />
          <Route path="/all" element={<CategoryPage scope="all" icon={<Circle size={22} />} />} />
          <Route path="/financial" element={<CategoryPage scope="financial" icon={<DollarSign size={22} />} />} />
          <Route path="/tech" element={<CategoryPage scope="tech" icon={<Monitor size={22} />} />} />
          <Route path="/un" element={<CategoryPage scope="un" icon={<Globe size={22} />} />} />
          <Route path="/humanitarian" element={<CategoryPage scope="humanitarian" icon={<HandHeartIcon size={22} />} />} />
          <Route path="/media" element={<CategoryPage scope="media" icon={<Newspaper size={22} />} />} />
          <Route path="/custom" element={<CustomPage />} />
          <Route path="/sources" element={<SourcesPage />} />
          <Route path="/methodology" element={<MethodologyPage />} />
          <Route path="*" element={<Navigate to="/all" replace />} />
        </Route>
      </Routes>
    </LiveProvider>
  );
}
