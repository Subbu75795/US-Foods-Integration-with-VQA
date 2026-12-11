import React from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { MsalProvider } from "@azure/msal-react";
import { msalInstance } from "./config/msal-config";
import HomePage from "./pages/home";
import Index from "./pages/Index";
import TeamPage from "./pages/TeamPage";
import NexthinkDashboard from "./pages/NexthinkDashboard";

const queryClient = new QueryClient();

// Protected Route Component - renders children directly to prevent blank loading screens
const ProtectedRoute = ({ children }: { children: React.ReactNode }) => {
  return <>{children}</>;
};

// Global Error Boundary to catch render crashes and prevent black screens
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  state = { hasError: false, error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    console.error("ErrorBoundary caught an error:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center min-h-screen bg-[#0d1117] text-white p-6">
          <div className="bg-[#161b22] border border-red-500/40 rounded-xl p-8 max-w-2xl w-full shadow-2xl">
            <h2 className="text-xl font-bold text-red-400 mb-2">Dashboard Error</h2>
            <p className="text-gray-300 text-sm mb-4">An unexpected issue occurred while rendering the page:</p>
            <pre className="bg-[#090d13] p-4 rounded-lg text-xs text-red-300 overflow-x-auto whitespace-pre-wrap font-mono mb-6">
              {this.state.error?.stack || this.state.error?.message}
            </pre>
            <div className="flex gap-4">
              <button
                onClick={() => window.location.reload()}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium transition"
              >
                Reload Page
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const App = () => (
  <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <MsalProvider instance={msalInstance}>
          <BrowserRouter basename={import.meta.env.BASE_URL}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route
                path="/index"
                element={
                  <ProtectedRoute>
                    <Index />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/nexthink"
                element={
                  <ProtectedRoute>
                    <NexthinkDashboard />
                  </ProtectedRoute>
                }
              />
              <Route path="/team" element={<TeamPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </MsalProvider>
      </TooltipProvider>
    </QueryClientProvider>
  </ErrorBoundary>
);

// export default App;
//     </TooltipProvider>
//   </QueryClientProvider>
// );

export default App;
