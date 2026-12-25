import React from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { TopNav } from '../components/TopNav';
import { GitHubIcon } from '../components/icons';

export const About: React.FC = () => {
  const { t } = useTranslation();

  return (
    <>
      <TopNav />
      <main className="flex-1 overflow-y-auto bg-[#f8f7f5] px-4 py-8 md:py-14">
        <div className="max-w-lg mx-auto bg-white rounded-3xl shadow-sm border border-gray-200/80 p-6 md:p-10 flex flex-col items-center text-center gap-5">
          <div className="bg-[#f4f1ea] w-20 h-20 rounded-full flex items-center justify-center">
            <img src="/logo.svg" alt="Rotas Logo" className="h-12 w-auto drop-shadow-sm" />
          </div>

          <div className="flex flex-col items-center gap-2">
            <h1 className="text-3xl font-extrabold text-gray-900 tracking-tight flex items-center gap-2">
              Rotas
              <span className="bg-[#4a6b46] text-white text-[10px] px-2.5 py-0.5 rounded-full uppercase tracking-wider font-extrabold">
                {t('about.beta')}
              </span>
            </h1>
            <p className="text-gray-600 text-sm md:text-base leading-relaxed">
              {t('about.description')}
            </p>
          </div>

          <div className="w-full bg-[#f8f7f5] rounded-2xl p-5 flex flex-col items-center gap-3 border border-gray-100">
            <div>
              <p className="text-sm font-bold text-gray-800">{t('about.developedBy')}</p>
              <p className="text-xs text-gray-500 mt-0.5">{t('about.openSource')}</p>
            </div>
            <a
              href="https://github.com/icaromh/rotas"
              target="_blank"
              rel="noreferrer"
              className="text-sm text-[#4a6b46] hover:text-[#395336] font-bold hover:underline flex items-center gap-1.5 transition-colors"
            >
              <GitHubIcon size={16} />
              {t('about.viewOnGithub')}
            </a>
          </div>

          <Link
            to="/"
            className="mt-2 inline-flex items-center justify-center rounded-full bg-[#4a6b46] hover:bg-[#3d593a] text-white font-bold text-sm px-6 py-2.5 transition-colors"
          >
            {t('nav.planner')}
          </Link>
        </div>
      </main>
    </>
  );
};
