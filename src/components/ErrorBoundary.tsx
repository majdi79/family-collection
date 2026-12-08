import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      message: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    const raw = error?.message || 'حدث خطأ غير متوقع.';
    return {
      hasError: true,
      message: raw,
    };
  }

  componentDidCatch(error: Error): void {
    console.error('Application ErrorBoundary caught:', error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6" dir="rtl">
        <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl p-8 space-y-5">
          <div className="flex items-center gap-3 text-red-700">
            <AlertTriangle className="w-6 h-6 shrink-0" />
            <h1 className="text-xl font-bold font-display">تعذّر إكمال العملية</h1>
          </div>

          <p className="text-sm text-slate-600 leading-relaxed">
            حدث خطأ أثناء الاتصال بقاعدة بيانات Supabase أو التحقق من الصلاحيات. يرجى التأكد من
            إعداد متغيرات البيئة وتنفيذ ملف <span className="font-mono">supabase_setup.sql</span> ثم
            إعادة تحميل الصفحة.
          </p>

          <div
            className="text-xs font-mono text-slate-500 bg-slate-50 border border-slate-200 rounded-lg p-3 break-words"
            dir="ltr"
          >
            {this.state.message}
          </div>

          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium rounded-lg transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>إعادة تحميل البرنامج</span>
          </button>
        </div>
      </div>
    );
  }
}
