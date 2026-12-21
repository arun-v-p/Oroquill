import { Link } from 'react-router-dom';
import { DaylineMark } from '../components/layout/Dayline';

export function NotFoundPage() {
  return (
    <div className="route-message">
      <DaylineMark />
      <span>404</span>
      <h1>Page not found</h1>
      <p>That route does not exist. It may be a stale link from an older build.</p>
      <Link to="/" className="btn btn--primary">
        Back to Today
      </Link>
    </div>
  );
}
