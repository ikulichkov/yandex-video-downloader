"""Confined streamed WebM writer. No URL fetching; one locked partial per source."""
import base64, hashlib, os, re, shutil
from pathlib import Path

class Writer:
    def __init__(self,url,title,target=None):
        self.target=(target or Path.home()/'Downloads'/'Яндекс Видео').resolve();self.target.mkdir(parents=True,exist_ok=True)
        self.key=hashlib.sha256(url.encode()).hexdigest()[:20]
        self.part=self.target/('.record-'+self.key+'.webm.part');lock=self.target/('.record-'+self.key+'.lock')
        if self.part.is_symlink() or lock.is_symlink():raise ValueError('unsafe path')
        self.lock=lock.open('a+b');self.file=None;self.size=0;self.sequence=0
        try:
            if os.name=='nt':
                import msvcrt
                self.lock.seek(0);self.lock.write(b'0');self.lock.flush();self.lock.seek(0);msvcrt.locking(self.lock.fileno(),msvcrt.LK_NBLCK,1)
            else:
                import fcntl
                fcntl.flock(self.lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            self.file=self.part.open('wb')
        except Exception:self.lock.close();raise
        self.title=re.sub(r'[<>:"/\\|?*\x00-\x1f]','_',str(title or 'Видео')).strip(' .').encode('utf-8')[:120].decode('utf-8','ignore') or 'Видео'
    def append(self,sequence,data):
        if type(sequence) is not int or sequence!=self.sequence or not isinstance(data,str) or len(data)>12000:raise ValueError('invalid sequence/chunk')
        chunk=base64.b64decode(data,validate=True)
        if not chunk or len(chunk)>8192 or self.size+len(chunk)>8*1024**3:raise ValueError('recording size limit')
        if self.sequence==0 and not chunk.startswith(b'\x1a\x45\xdf\xa3'):raise ValueError('not WebM')
        if shutil.disk_usage(self.target).free<256*1024**2:raise OSError('disk space')
        self.file.write(chunk);self.size+=len(chunk);self.sequence+=1
    def finish(self,complete):
        if self.size<128:raise ValueError('empty recording')
        self.file.flush();os.fsync(self.file.fileno());self.file.close();self.file=None
        name=f'{self.title} [{self.key}] [{"просмотр" if complete else "фрагмент"}].webm'
        dest=self.target/name
        # Atomic publish without overwriting an existing download on Windows/macOS.
        os.link(self.part,dest);self.part.unlink()
        return str(dest)
    def close(self):
        if self.file:self.file.close();self.file=None
        if self.part.exists() and not self.part.is_symlink():self.part.unlink()
        self.lock.close()

def serve(first,stream,read_message,send):
    writer=None
    try:
        writer=Writer(first['url'],first.get('title'))
        send({'status':'record-ready'})
        while True:
            msg=read_message(stream);action=msg.get('action')
            if action=='record-data':
                writer.append(msg.get('sequence'),msg.get('data'));send({'status':'record-ack','sequence':msg['sequence'],'bytes':writer.size})
            elif action=='record-finish':
                complete=msg.get('complete') is True
                filename=writer.finish(complete)
                send({'status':'done' if complete else 'partial','filename':filename,'text':'Полная запись просмотра сохранена' if complete else 'Фрагмент просмотра сохранён; это не полный ролик'});return 0
            elif action=='cancel':send({'status':'cancelled','text':'Запись отменена'});return 0
            else:raise ValueError('unknown recording command')
    except FileExistsError:send({'status':'error','text':'Такая запись уже есть в папке. Существующий файл сохранён.'});return 1
    except Exception:send({'status':'error','text':'Запись прервана: нет места, нарушен порядок данных или файл занят. Полная запись не сохранена.'});return 1
    finally:
        if writer:writer.close()
