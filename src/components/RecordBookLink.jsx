import { Link } from 'react-router-dom';
import { claimableRecordCount } from '../lib/records';
import Icon from './Icon.jsx';

/** 기록 책으로 가는 단추. 아직 안 받은 보상이 있으면 점으로 알린다. */
export default function RecordBookLink({ student }) {
  const waiting = claimableRecordCount(student);
  return (
    <Link to="/student/records" className="relative inline-flex items-center gap-2 rounded-2xl bg-indigo-100 px-4 py-2 text-indigo-600">
      <Icon name="trophy" size={18} />
      기록 책
      {waiting > 0 && (
        <span className="absolute -right-1 -top-1 h-3 w-3 rounded-full bg-rose-500" title={`받을 보상 ${waiting}개`}>
          <span className="sr-only">받을 보상 {waiting}개</span>
        </span>
      )}
    </Link>
  );
}
