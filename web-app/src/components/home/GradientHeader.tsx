'use client';

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good Morning';
  if (hour < 17) return 'Good Afternoon';
  return 'Good Evening';
}

function getTodayDate(): string {
  return new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
}

export function GradientHeader({ userName }: { userName?: string }) {
  return (
    <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-amber-800 via-orange-700 to-orange-500 p-6 text-white">
      {/* Background pattern */}
      <div className="absolute inset-0 opacity-10">
        <div className="absolute top-0 right-0 w-64 h-64 bg-white rounded-full blur-3xl transform translate-x-1/2 -translate-y-1/2" />
        <div className="absolute bottom-0 left-0 w-48 h-48 bg-white rounded-full blur-3xl transform -translate-x-1/2 translate-y-1/2" />
      </div>

      <div className="relative z-10">
        {/* Greeting */}
        <h1 className="text-2xl font-bold mb-1">{getGreeting()}</h1>
        {userName && <p className="text-white/80 text-lg mb-1">{userName}</p>}
        <p className="text-white/60 text-sm">{getTodayDate()}</p>
      </div>
    </div>
  );
}
