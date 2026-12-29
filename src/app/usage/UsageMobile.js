"use client";

import { useRouter } from 'next/navigation';

const sectionStyle = {
    padding: '1.2rem',
    border: '1px solid var(--border-color)',
    borderRadius: '1rem',
    background: 'var(--surface-raised)',
};

export default function UsagePage() {
    const router = useRouter();

    return (
        <main style={{ width: 'min(100%, 760px)', minHeight: '100dvh', margin: '0 auto', padding: 'max(1.25rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right)) max(2rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left))', color: 'var(--text-primary)', background: 'var(--surface)' }}>
            <button type="button" onClick={() => router.push('/')} style={{ minHeight: 44, padding: '0 0.9rem', border: '1px solid var(--border-color)', borderRadius: '0.7rem', background: 'var(--surface-raised)', color: 'var(--text-primary)', fontWeight: 700 }}>← 戻る</button>
            <header style={{ margin: '1.3rem 0 1.5rem' }}>
                <p style={{ margin: 0, color: 'var(--accent)', fontSize: '0.75rem', fontWeight: 800, letterSpacing: '0.12em' }}>RADEXAM MOBILE</p>
                <h1 style={{ margin: '0.25rem 0 0.45rem', fontSize: 'clamp(1.8rem, 7vw, 2.6rem)' }}>モバイル版の使い方</h1>
                <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.7 }}>iPhone・iPad・Androidで、Mac/PC版の試験データを使って演習するためのアプリです。</p>
            </header>

            <div style={{ display: 'grid', gap: '1rem' }}>
                <section style={sectionStyle}>
                    <h2 style={{ margin: '0 0 0.55rem', fontSize: '1.15rem' }}>1. PCと直接同期する</h2>
                    <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.7 }}>同じWi-Fiで両端末のホームから「端末間同期」を開きます。PCのQRコードを「カメラで読み取る」で読み取り、接続が進まなければ「接続する」を押します。初回はPCから送信し、モバイルで反映して返信、PCで反映して完了します。核医学の巻末図が参照するPDFはファイル全体を同期します。</p>
                </section>
                <section style={sectionStyle}>
                    <h2 style={{ margin: '0 0 0.55rem', fontSize: '1.15rem' }}>2. 次回からの同期を簡単にする</h2>
                    <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.7 }}>同期完了後に自分の端末であることを確認し、両方で「自動同期を許可」を押します。以降はQR接続で差分を同期し、競合時は変更内容を確認できます。「最終同期」で履歴を確認したり、許可を解除したりできます。</p>
                </section>
                <section style={sectionStyle}>
                    <h2 style={{ margin: '0 0 0.55rem', fontSize: '1.15rem' }}>3. 演習・記録・編集</h2>
                    <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.7 }}>年度・ジャンル・出題数を選び、演習を開始します。正誤、お気に入り、中断位置は自動保存されます。回答表示後は解説とジャンルを編集できます。</p>
                </section>
                <section style={sectionStyle}>
                    <h2 style={{ margin: '0 0 0.55rem', fontSize: '1.15rem' }}>4. ほかの方法で同期する</h2>
                    <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.7 }}>同じWi-Fiを使えない場合は「ファイル共有」で依頼と返信を往復します。Google Drive・OneDriveも「データ管理」から利用できます。クラウドでは先に「クラウドから更新を取得」を押し、編集後に「この端末の変更を送信」を押します。</p>
                </section>
                <section style={sectionStyle}>
                    <h2 style={{ margin: '0 0 0.55rem', fontSize: '1.15rem' }}>5. 手動バックアップも保存する</h2>
                    <p style={{ margin: 0, color: 'var(--text-secondary)', lineHeight: 1.7 }}>緊急復旧用として、データ管理から.radexamファイルを書き出して保管できます。クラウドを使わない端末間移動にも利用できます。</p>
                </section>
            </div>

            <aside style={{ marginTop: '1rem', padding: '1rem', borderRadius: '0.9rem', background: 'var(--warning-soft)', color: 'var(--warning-text)', lineHeight: 1.65 }}>
                同じ項目を複数端末で変更すると競合になります。取得してから編集し、編集後に送信すると競合を減らせます。
            </aside>

            <aside style={{ marginTop: '1rem', padding: '1rem', borderRadius: '0.9rem', background: 'var(--accent-soft)', color: 'var(--accent)', lineHeight: 1.65 }}>
                ホーム画面へ追加すると、通常のアプリに近い全画面表示で利用できます。iPhone／iPadはSafariの共有メニュー、Androidはブラウザのメニューから追加してください。
            </aside>
        </main>
    );
}
