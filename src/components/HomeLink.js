import Link from 'next/link';
import styles from './HomeLink.module.scss';

export default function HomeLink() {
    return (
        <Link href="/" prefetch={false} className={styles.home}>
            <span aria-hidden="true">←</span> ホームへ戻る
        </Link>
    );
}
