import { useCallback, useRef } from 'react';
import Quill from 'quill';
import 'quill/dist/quill.snow.css';
import { useSupplier } from '../../context/supplierContext';
import QuillCursors from 'quill-cursors'; // Import the cursor plugin
import CollaborativeImage from '../../helpers/CollaborativeImage';
import { QuillImageTools } from '../../helpers/QuillImageTools';

Quill.register('modules/cursors', QuillCursors); // Register the cursors module
Quill.register(CollaborativeImage, true);

const Editor = () => {
    const { darkMode, setQuill } = useSupplier(); // Get darkMode from context
    const imageToolsRef = useRef(null);

    const wrapperRef = useCallback(wrapper => {
        if (wrapper == null) {
            imageToolsRef.current?.destroy();
            imageToolsRef.current = null;
            setQuill(null);
            return;
        }
        imageToolsRef.current?.destroy();
        wrapper.innerHTML = ''; // Clear the wrapper content

        const editor = document.createElement('div');
        editor.style.minHeight = '30em';
        editor.style.maxHeight = '80em';
        editor.style.borderRadius = '10px';

        // Apply dark or light theme styles dynamically based on darkMode
        if (darkMode) {
            editor.classList.add('bg-gray-800', 'text-white');
            editor.style.color = 'white';
        } else {
            editor.classList.add('bg-white', 'text-black');
            editor.style.color = 'black';
        }

        wrapper.append(editor); 

        // Initialize Quill with the cursor module
        const q = new Quill(editor, {
            theme: 'snow',
            modules: {
                cursors: true, // Enable the cursor module
                toolbar: [
                    [{ 'header': [1, 2, false] }],
                    [{ 'size': ['small', false, 'large', 'huge'] }],
                    ['bold', 'italic', 'underline'],
                    ['image', 'code-block']
                ]
            }
        });
        imageToolsRef.current = new QuillImageTools(q, wrapper);

        // Set the Quill instance in context
        q.disable(); 
        q.setText('', 'silent');
        setQuill(q);
    }, [darkMode, setQuill]); 

    return <div className="w-full" ref={wrapperRef}></div>;
};

export default Editor;
