'use client';

import Link from 'next/link';
import { playUrl } from '@/lib/playLinks';
import { GaugemintTag } from '@/components/analytics/GaugemintTag';
import { CloudflareWebAnalytics } from '@/components/analytics/CloudflareWebAnalytics';
import { Radio, Smartphone, Mail, Calendar, Headphones, ArrowLeft } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';

export default function AboutPage() {
  return (
    <div className="min-h-screen bg-gradient-to-br from-orange-50 to-amber-100">
      <GaugemintTag />
      {/* Header */}
      <div className="bg-gradient-to-br from-amber-800 via-orange-700 to-orange-500 text-white p-6 pb-12">
        <Link href="/episodes" className="inline-flex items-center gap-2 text-white/80 hover:text-white mb-6">
          <ArrowLeft className="w-4 h-4" />
          Back to App
        </Link>
        <div className="flex items-center gap-4 mb-4">
          <div className="w-16 h-16 bg-white/20 rounded-2xl flex items-center justify-center">
            <Radio className="w-8 h-8" />
          </div>
          <div>
            <h1 className="text-3xl font-bold">Audexa</h1>
            <p className="text-white/80">Your AI-powered daily audio briefing</p>
          </div>
        </div>
      </div>

      <div className="max-w-2xl mx-auto px-4 -mt-6">
        {/* App Store Links */}
        <Card className="mb-6 shadow-lg">
          <CardContent className="p-6">
            <div className="flex items-center gap-3 mb-4">
              <Smartphone className="w-6 h-6 text-orange-600" />
              <h2 className="text-xl font-semibold">Get the Mobile App</h2>
            </div>
            <p className="text-gray-600 mb-6">
              Download Audexa on your mobile device for the best experience with background playback, notifications, and more.
            </p>
            <div className="flex flex-col sm:flex-row gap-3">
              <a
                href="https://apps.apple.com/us/app/audexa/id6756477258"
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1"
              >
                <Button className="w-full h-14 bg-black hover:bg-gray-800 text-white">
                  <div className="flex items-center gap-3">
                    <svg className="w-8 h-8" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M18.71 19.5c-.83 1.24-1.71 2.45-3.05 2.47-1.34.03-1.77-.79-3.29-.79-1.53 0-2 .77-3.27.82-1.31.05-2.3-1.32-3.14-2.53C4.25 17 2.94 12.45 4.7 9.39c.87-1.52 2.43-2.48 4.12-2.51 1.28-.02 2.5.87 3.29.87.78 0 2.26-1.07 3.81-.91.65.03 2.47.26 3.64 1.98-.09.06-2.17 1.28-2.15 3.81.03 3.02 2.65 4.03 2.68 4.04-.03.07-.42 1.44-1.38 2.83M13 3.5c.73-.83 1.94-1.46 2.94-1.5.13 1.17-.34 2.35-1.04 3.19-.69.85-1.83 1.51-2.95 1.42-.15-1.15.41-2.35 1.05-3.11z"/>
                    </svg>
                    <div className="text-left">
                      <p className="text-xs opacity-80">Download on the</p>
                      <p className="text-lg font-semibold -mt-1">App Store</p>
                    </div>
                  </div>
                </Button>
              </a>
              <a
                href={playUrl('about')}
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1"
              >
                <Button className="w-full h-14 bg-black hover:bg-gray-800 text-white">
                  <div className="flex items-center gap-3">
                    <svg className="w-7 h-7" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M3,20.5V3.5C3,2.91 3.34,2.39 3.84,2.15L13.69,12L3.84,21.85C3.34,21.6 3,21.09 3,20.5M16.81,15.12L6.05,21.34L14.54,12.85L16.81,15.12M20.16,10.81C20.5,11.08 20.75,11.5 20.75,12C20.75,12.5 20.53,12.9 20.18,13.18L17.89,14.5L15.39,12L17.89,9.5L20.16,10.81M6.05,2.66L16.81,8.88L14.54,11.15L6.05,2.66Z"/>
                    </svg>
                    <div className="text-left">
                      <p className="text-xs opacity-80">Get it on</p>
                      <p className="text-lg font-semibold -mt-1">Google Play</p>
                    </div>
                  </div>
                </Button>
              </a>
            </div>
          </CardContent>
        </Card>

        {/* Features */}
        <Card className="mb-6 shadow-lg">
          <CardContent className="p-6">
            <h2 className="text-xl font-semibold mb-4">Features</h2>
            <div className="space-y-4">
              <div className="flex items-start gap-4">
                <div className="w-10 h-10 bg-orange-100 rounded-lg flex items-center justify-center flex-shrink-0">
                  <Mail className="w-5 h-5 text-orange-600" />
                </div>
                <div>
                  <h3 className="font-medium">Email Summaries</h3>
                  <p className="text-sm text-gray-600">Get your important emails summarized and read to you in a podcast format</p>
                </div>
              </div>
              <div className="flex items-start gap-4">
                <div className="w-10 h-10 bg-orange-100 rounded-lg flex items-center justify-center flex-shrink-0">
                  <Calendar className="w-5 h-5 text-orange-600" />
                </div>
                <div>
                  <h3 className="font-medium">Calendar Updates</h3>
                  <p className="text-sm text-gray-600">Know your schedule for the day with calendar event summaries</p>
                </div>
              </div>
              <div className="flex items-start gap-4">
                <div className="w-10 h-10 bg-orange-100 rounded-lg flex items-center justify-center flex-shrink-0">
                  <Headphones className="w-5 h-5 text-orange-600" />
                </div>
                <div>
                  <h3 className="font-medium">AI Podcast Format</h3>
                  <p className="text-sm text-gray-600">Two-host conversational style makes your briefing engaging and easy to follow</p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* About */}
        <Card className="mb-6 shadow-lg">
          <CardContent className="p-6">
            <h2 className="text-xl font-semibold mb-4">About</h2>
            <p className="text-gray-600 mb-4">
              Audexa transforms your daily information overload into a personalized audio experience.
              Connect your email and calendar to receive a daily briefing that keeps you informed
              while you commute, exercise, or start your day.
            </p>
            <p className="text-gray-600">
              Powered by advanced AI, Audexa intelligently summarizes your emails, highlights important
              calendar events, and delivers everything in a natural two-host podcast format.
            </p>
          </CardContent>
        </Card>

        {/* Footer */}
        <div className="text-center py-6 text-sm text-gray-500">
          <p>Made by Kreative Koala</p>
          <p className="mt-1">© {new Date().getFullYear()} Audexa. All rights reserved.</p>
        </div>
      </div>
      {/* Cloudflare Web Analytics: public pages only, last in the page (components/analytics/CloudflareWebAnalytics.tsx). */}
      <CloudflareWebAnalytics />
    </div>
  );
}
