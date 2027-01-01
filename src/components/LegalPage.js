import HomeLink from '@/components/HomeLink';
import styles from './LegalPage.module.scss';

export default function LegalPage({ eyebrow, title, lead, children }) {
    return (
        <main className={styles.page}>
            <HomeLink />
            <header className={styles.header}>
                <span className={styles.eyebrow}>{eyebrow}</span>
                <h1>{title}</h1>
                <p>{lead}</p>
            </header>

            <article className={styles.content}>{children}</article>

            <footer className={styles.footer}>
                <p>制定日：2026年8月18日</p>
            </footer>
        </main>
    );
}
