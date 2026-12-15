export interface User {
  id: string;
  email: string;
  name?: string;
}

export interface Topic {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  category: string;
  targetDurationMinutes?: number;
  isActive?: boolean;
  /** `['all']` = for everyone; a specific code (e.g. `['ja']`) = curated for that locale only. */
  languages?: string[];
  localizedNames?: Record<string, string>;
  localizedDescriptions?: Record<string, string>;
}

export interface ScriptSegment {
  speaker: 'host1' | 'host2';
  text: string;
  type?: 'intro' | 'content' | 'transition' | 'outro';
}

export interface Script {
  segments: ScriptSegment[];
  totalSegments: number;
  estimatedDurationSeconds?: number;
}

export interface Episode {
  id: string;
  title: string;
  description?: string;
  audioUrl?: string;
  durationSeconds?: number;
  status: 'pending' | 'generating' | 'completed' | 'failed';
  createdAt: string;
  updatedAt?: string;
  topicId?: string;
  topic?: Topic;
  script?: Script;
}

export interface UserPreferences {
  language: string;
  bookmarkedTopicIds: string[];
  hiddenTopicIds: string[];
}
