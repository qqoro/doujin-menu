import type { SeriesMatchGrade } from "../../types/ipc.js";

export interface Book {
  id: number;
  title: string;
  volume: number | null;
  path: string;
  cover_path: string | null;
  page_count: number;
  added_at: string;
  last_read_at: string | null;
  current_page: number | null;
  is_favorite: boolean;
  rating: number; // 0(미평가)~5
  is_offline?: boolean; // 라이브러리 폴더 접근 불가(외장하드 분리 등) 시 true
  hitomi_id?: string | null;
  // 증분 스캔 캐시 키 (ZIP/CBZ 파일만). 값이 같으면 재스캔을 건너뛴다.
  file_mtime?: number | null;
  file_size?: number | null;
  // 압축 책 옆 파일(<파일명>.info.txt)의 mtime. 없으면 null
  info_mtime?: number | null;
  // 내용 지문. 아직 계산하지 않았거나 읽지 못했으면 null
  fingerprint?: string | null;
  artists?: Artist[];
  tags?: Tag[];
  groups?: Group[];
  characters?: Character[];
  type?: string | null;
  language_name_english?: string | null;
  language_name_local?: string | null;
  // 시리즈 그룹 관련 필드 (자동 시리즈 감지 기능)
  series_collection_id?: number | null;
  series_order_index?: number | null;
  series_collection?: SeriesCollection; // 조인 시 포함될 수 있음
}

export interface Series {
  id: number;
  name: string;
}

export interface Artist {
  id: number;
  name: string;
}

export interface Tag {
  id: number;
  name: string;
  color: string | null;
}

export interface Group {
  id: number;
  name: string;
}

export interface Character {
  id: number;
  name: string;
}

export interface BookArtist {
  book_id: number;
  artist_id: number;
  role: string | null;
}

export interface BookTag {
  book_id: number;
  tag_id: number;
}

export interface BookSeries {
  book_id: number;
  series_id: number;
}

export interface SeriesCollection {
  id: number;
  name: string;
  description: string | null;
  cover_image: string | null;
  is_auto_generated: boolean;
  is_manually_edited: boolean;
  match_grade: SeriesMatchGrade | null;
  created_at: string;
  updated_at: string;
}

export interface SeriesCollectionWithBooks extends SeriesCollection {
  books: Book[];
  book_count: number;
}
