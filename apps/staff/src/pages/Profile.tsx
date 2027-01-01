import { PageHeader, ProfileEditor, type PhotoUpload, type TeacherProfileData } from '@hanamaru/ui';
import { api } from '../api.js';

// 自分のプロフィール（TC-07）。生徒の画面の「講師」とホームに表示される

export function Profile() {
  return (
    <div className="page-narrow">
      <PageHeader title="プロフィール" description="生徒の「ホーム」と「講師」の画面に出ます。" />
      <ProfileEditor
        load={() => api.get<TeacherProfileData>('/profile')}
        save={(input) => api.put<TeacherProfileData>('/profile', input)}
        savePhoto={(upload: PhotoUpload) => api.put<TeacherProfileData>('/profile/photo', upload)}
        deletePhoto={() => api.del('/profile/photo')}
      />
    </div>
  );
}
